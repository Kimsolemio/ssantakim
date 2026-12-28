/**
 * 이유식 판정: 월령·알레르기·먹어 본 재료로 "지금 먹여도 되는가"를 정한다.
 * 요리조리 화면·AI 서버·아이하루가 모두 이 파일 하나를 쓴다 (규칙이 갈라지지 않게).
 */
import { addDays, provisionalKey } from "../keys";
import { foodBaseName } from "../matching";
import type { Ingredient, RecipeDraft } from "../schemas";
import { allergensInName, findAllergenWords, maskIdioms } from "./allergens";
import { ALLERGENS, BABY_FOODS, type AllergenId, type BabyFood } from "./foods";
import { BABY_STAGES, type Amount, type Stage } from "./guide";
import type { BabyContext, BabyProfile } from "./profile";
import { KIND_LABEL, type BabyRecipe } from "./recipes";

const parse = (s: string) => s.split("-").map(Number) as [number, number, number];
/** 만 개월 수 */
export function babyMonths(birth: string, today: string): number {
  const [y, m, d] = parse(birth), [ty, tm, td] = parse(today);
  // 31일생은 말일이 짧은 달에는 그 달 말일을 한 달이 찬 날로 본다
  const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return (ty - y) * 12 + (tm - m) - (td < Math.min(d, last) ? 1 : 0);
}
export function daysBetween(a: string, b: string): number {
  const [y, m, d] = parse(a), [ty, tm, td] = parse(b);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86_400_000);
}
/** n개월이 되는 날 */
export function monthDay(birth: string, n: number): string {
  const [y, m, d] = parse(birth);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

export function stageOf(months: number): Stage | null {
  return BABY_STAGES.find((s) => months >= s.from && months <= s.to) ?? null;
}
export function amountOf(months: number): Amount | null {
  return stageOf(months)?.amounts.find((a) => months >= a.from && months <= a.to) ?? null;
}
export function babyContext(p: BabyProfile, today: string): BabyContext {
  const e = Object.entries(p.tried);
  return {
    months: Math.max(0, Math.min(60, babyMonths(p.birth, today))),
    allergies: p.allergies.slice(0, 20),
    ok: e.filter(([, t]) => t.result === "ok").map(([id]) => id).slice(0, 250),
    bad: e.filter(([, t]) => t.result === "bad").map(([id]) => id).slice(0, 50),
  };
}

// ───────── 이름 → 재료

const squash = (s: string) => provisionalKey(s);
const BY_NAME = new Map<string, BabyFood>();
for (const f of BABY_FOODS) for (const n of [f.name, ...f.aliases]) { const k = squash(n); if (!BY_NAME.has(k)) BY_NAME.set(k, f); }
const BY_ID = new Map(BABY_FOODS.map((f) => [f.id, f]));
export const babyFoodById = (id: string): BabyFood | undefined => BY_ID.get(id);
const NAMES = [...BY_NAME.keys()].filter((n) => n.length >= 2).sort((a, b) => b.length - a.length);

/**
 * 앞에 붙어도 같은 재료인 말 (산지·상표·손질). 여기 없는 말이 앞에 붙으면 다른 식품일 수 있어 모르는 재료로 둔다:
 * "아몬드버터"는 버터가 아니고 "메밀가루"는 밀가루가 아니다
 */
const HEAD = new RegExp(`^(?:${[
  "국내산", "국산콩", "우리콩", "국산", "수입산", "수입", "호주산", "미국산", "뉴질랜드산", "노르웨이산", "노르웨이", "칠레산", "제주산", "제주", "완도산", "완도", "강원도", "강원", "해남", "의성", "이천", "여주", "철원", "신안", "통영",
  "풀무원", "서울", "매일", "남양", "연세", "파스퇴르", "덴마크", "상하목장", "상하", "청정원", "해찬들", "샘표", "종가집", "종가", "곰곰", "노브랜드", "피코크", "초록마을", "한살림", "자연드림", "동원", "사조", "cj", "비비고", "하림", "마니커", "올가",
  "유기농", "무농약", "친환경", "무항생제", "동물복지", "자연산", "신선한", "신선", "햇", "어린", "미니", "꼬마", "왕", "무염", "저염", "무가당", "무첨가",
  "냉동", "냉장", "해동한", "해동", "손질한", "손질", "깐", "세척", "잘게다진", "곱게다진", "다진", "곱게간", "갈은", "간", "채썬", "잘게썬", "썬", "자른", "저민", "편", "삶은", "찐", "데친", "구운", "볶은", "으깬", "잘익힌", "푹익힌", "익힌", "완숙", "불린", "씻은", "껍질벗긴", "씨뺀", "순살", "이유식용", "아기용", "통",
].join("|")})+$`, "u");
/** 고기 앞에 붙는 종류 이름: 표의 재료와 종류가 같을 때만 (돼지 등심은 소 등심이 아니다) */
const MEAT: [RegExp, (id: string) => boolean][] = [
  [/(?:소고기|쇠고기|한우|소)$/, (id) => id.startsWith("beef")], [/(?:돼지고기|돼지|한돈)$/, (id) => id.startsWith("pork")], [/(?:닭고기|닭)$/, (id) => id.startsWith("chicken")],
];
/** 앞말 머리만 떼고 봐도 같은 재료인가 */
function sameWithHead(head: string, f: BabyFood): boolean {
  if (!head || HEAD.test(head)) return true;
  // "생표고", "생미역": 채소·과일·해조류는 생것이어도 같은 재료. 고기·생선·알은 RAW 에서 따로 본다
  if (head === "생" && (["채소류", "과일류", "해조류"].includes(f.group) || RAW_COOK.test(head + squash(f.name.replace(/^냉동\s*/, ""))))) return true;
  for (const [re, ok] of MEAT) if (re.test(head)) { const rest = head.replace(re, ""); return ok(f.id) && (!rest || HEAD.test(rest)); }
  return false;
}
/** 뒤에 붙어도 같은 재료인 말 */
const TAIL = /^(살|잎|채|즙|퓌레|퓨레|큐브|가루|분말|국물|육수|다짐|다짐육|다진것|간것|조각|토막|슬라이스|송이|꽃송이)$/;
/** 가공식품: 자료의 재료 이름이 들어 있어도 그 재료로 보지 않는다 */
const PROCESSED = /(주스|쥬스|즙음료|칩|스낵|과자|쿠키|크래커|사탕|캔디|시럽|조청|물엿|올리고당|아이스크림|빙과|콜라|사이다|탄산|에이드|음료|커피|라떼|녹차|홍차|맥주|소주|와인|막걸리|맛술|미림|청주|정종|라면|돈까스|돈가스|튀김|만두|도넛|액젓|젓갈|젓$|명란|장아찌|피클|드레싱|양념장|조미료|다시다|스톡|떡|핫도그|피자|통조림|샐러드|스테비아|알룰로스|사카린|자일리톨|에리스리톨|아가베|흑당|다시다|미원|굴소스|케첩|케찹|머스터드|부이용|(?:매실|유자|생강|레몬|사과|배|딸기|자몽|오미자|도라지|모과|대추|귤|복숭아)청$|초코우유|딸기우유|바나나우유|커피우유|가공유|볶음밥|김밥|도시락|훈제|팝콘|마시멜로|양갱|약과|유과|강정|한과|호떡|육포|쥐포|진미채|식혜|수정과|햄$|쯔유|사골(?:국물|육수|곰탕)|연두(?!부|색|빛)|코인육수|육수한알|파우더|후추|스프$|참치액)/;
/** 꿀이 든 것. "꿀고구마"처럼 붙여 쓴 품종 이름은 빼고 */
const HONEY = /꿀(?!고구마|사과|참외|배(?![가-힣])|수박|호박|밤|귤|복숭아|자두|꺽|팁|잠)|허니|honey|마누카|로열젤리|로얄젤리|프로폴리스/;
/** "꿀 고구마"처럼 띄어 쓰면 품종 이름인지 꿀을 넣은 것인지 알 수 없다 */
const HONEY_VARIETY = /^꿀\s+(?:고구마|사과|참외|배|수박|호박|밤|귤|복숭아|자두)(?:\s|\d|\(|$)/;
/** 날것으로 먹는 것: 개월 수와 상관없이 막는다 */
const RAW_DISH = /육회|물회|회덮밥|초밥|사시미|스시|타르타르|카르파초|반숙|수란|날달걀|날계란|생달걀|생계란|날노른자|생노른자|생굴|석화|훈제연어|간장게장|양념게장|새우장(?!조림|아찌)|연어장(?!조림|아찌)|비살균/;
/** "생달걀을 풀어 끓여요"처럼 바로 익히는 말이 이어지면 날것이 아니다 */
const RAW_EGG = /^[날생](?:달걀|계란|노른자)$/;
const COOKED = /^[^.!?\n]{0,40}(?:익[히혀힌]|끓[이여인]|삶|쪄|찌|찐|부치|부쳐|굽|구워|볶)/u;
const RAW_FISH = /(?:연어|참치|광어|우럭|도미|방어|모둠|모듬|생선|송어|숭어|농어)회$/;
/** 익히지 않은 채로 파는 생물 (익히면 된다) */
const RAW_COOK = /생(?:연어|참치|고등어|새우|오징어|낙지|문어|주꾸미|쭈꾸미|전복|가리비|홍합|조개|바지락|관자)/;

/** 뒤에 붙은 양("소금 약간", "두부 1/2모", "설탕 1T 정도")을 뗀다 */
const UNIT = "kg|g|ml|l|cc|cm|tbsp|tsp|ts|t|개|알|구|큰술|작은술|큰스푼|작은스푼|티스푼|테이블스푼|밥숟가락|밥숟갈|숟가락|숟갈|스푼|술|컵|모|봉지|봉|팩|단|대|쪽|장|줌|꼬집|방울|마리|조각|토막|포기|송이|통|병|캔";
const AMOUNT = new RegExp(`\\s*(?:(?:아주\\s*)?(?:약간|조금|적당량|적당히|소량|살짝)(?:씩|만)?|(?:정도|가량|쯤)|(?:한|두|세|반|몇)\\s*(?:${UNIT})(?:씩|만)?|[\\d.,/⁄~-]+\\s*(?:${UNIT})(?:입|들이|씩|만)?|(?:중간|작은|큰|보통)\\s*(?:크기|것|거))\\s*$`, "iu");
/** 대괄호도 괄호로 */
const plain = (name: string) => name.normalize("NFKC").replace(/[[{<【]/g, "(").replace(/[\]}>】]/g, ")");
function withoutAmount(name: string): string {
  let n = plain(name).replace(/\(.*?\)/g, " ").trim();
  for (let i = 0; i < 4; i++) { const m = n.replace(AMOUNT, ""); if (m === n || !m.trim()) break; n = m.trim(); }
  return n;
}
const isHoney = (raw: string) => HONEY.test(raw.normalize("NFKC").toLowerCase());

/** 앞뒤에 붙은 말이 아기 음식에서 흔히 쓰는 손질 말뿐일 때만 뒤에서 자른다 (체다치즈 → 치즈 아님, 치즈가루 → 치즈 아님) */
const NO_TAIL = new Set(["baby_cheese", "bread", "jelly"]);

/** 재료 이름을 표에서 찾는다. 확실하지 않으면 null (모르는 재료) */
export function findBabyFood(name: string): BabyFood | null {
  // 같은 이름을 되풀이해 묻는다 (한 주 식단은 날마다 모든 레시피를 본다): 답이 이름만으로 정해지므로 기억해 둔다
  const hit = FOUND.get(name);
  if (hit !== undefined) return hit;
  const f = lookUp(name);
  if (FOUND.size >= 2000) FOUND.clear();
  FOUND.set(name, f);
  return f;
}
const FOUND = new Map<string, BabyFood | null>();
function lookUp(name: string): BabyFood | null {
  const core = withoutAmount(name);
  const n = squash(core);
  if (HONEY_VARIETY.test(name.trim())) return null;
  if (isHoney(name)) return BY_ID.get("honey")!;
  if (!n) return null;
  const exact = BY_NAME.get(n) ?? BY_NAME.get(squash(foodBaseName(core)));
  if (exact) return exact;
  if (PROCESSED.test(n)) return null;
  // "유기농 쌀", "간 배"처럼 재료 이름이 한 글자인 것
  const one = BY_NAME.get(n.slice(-1));
  if (one && HEAD.test(n.slice(0, -1))) return one;
  for (const a of NAMES) {
    if (n.length <= a.length) continue;
    const f = BY_NAME.get(a)!;
    // "국산한우안심" 처럼 끝이 재료 이름이거나, "대구살"처럼 뒤에 손질 말만 붙은 것
    if (n.endsWith(a)) { if (sameWithHead(n.slice(0, -a.length), f)) return f; continue; }
    const i = n.indexOf(a);
    if (i >= 0 && !NO_TAIL.has(f.id) && TAIL.test(n.slice(i + a.length)) && sameWithHead(n.slice(0, i), f)) return f;
  }
  return null;
}

// ───────── 판정

export type BabyStatus = "ok" | "new" | "later" | "limit" | "stop" | "unknown";
export type BabyVerdict = {
  status: BabyStatus;
  food: BabyFood | null;
  /** 짧은 표시 (배지) */
  label: string;
  /** 한 문장 이유 */
  reason: string;
};
type Ctx = Pick<BabyContext, "months" | "allergies" | "ok" | "bad">;

/**
 * 이름 하나를 판정한다. 막는 이유(이상 반응 → 알레르기 → 날것 → 월령)를 먼저 보고, 확실할 때만 괜찮다고 한다.
 * 괄호 안의 말("퓌레(꿀 첨가)", "육수(소금 간)")도 함께 본다
 */
export function checkBabyFood(raw: string, ctx: Ctx): BabyVerdict {
  const name = plain(raw);
  // "분유 또는 모유": 각각 보고 가장 조심할 것을 따른다
  const parts = name.replace(/\(.*?\)/g, " ").split(/\s+(?:또는|혹은)\s+|\s*\/\s*(?!\d)/).map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1) {
    const all = parts.map((p) => checkBabyFood(p, ctx));
    const rest = checkName(name, ctx);
    return rest.status === "stop" ? rest : all.sort((x, y) => WORST.indexOf(x.status) - WORST.indexOf(y.status))[0];
  }
  const main = checkName(name, ctx);
  if (main.status === "stop" || main.status === "later") return main;
  const inside = [...name.matchAll(/\((.*?)\)/g)].map((m) => m[1]).join(", ");
  if (!inside) return main;
  // "연어(생)", "노른자(반숙)"
  if (main.food && ["육류", "생선류", "조개류", "유제품·알류"].includes(main.food.group)) {
    if (/날것|횟감|회용|사시미|반숙|덜\s*익/.test(inside)) return RAW_STOP(main.food);
    if (/(?:^|[,\s])생(?:물)?(?=$|[,\s])/.test(inside) && main.food.group !== "유제품·알류") return RAW_LIMIT(main.food);
  }
  const hit = scanBabyText(inside, ctx, { known: [name.replace(/\(.*?\)/g, "")] })[0];
  return hit ? { ...hit.verdict, reason: `${hit.word}: ${hit.verdict.reason}` } : main;
}
const WORST: BabyStatus[] = ["stop", "later", "unknown", "limit", "new", "ok"];
const RAW_STOP = (food: BabyFood | null): BabyVerdict => ({ status: "stop", food, label: "날것은 안 돼요", reason: "날것이나 덜 익힌 것은 식중독 위험이 있어요. 속까지 완전히 익힌 것만 먹여요" });
const RAW_LIMIT = (food: BabyFood): BabyVerdict => ({ status: "limit", food, label: "꼭 익혀서", reason: "날것으로는 먹이지 않아요. 속까지 완전히 익혀서 줘요" });

function checkName(name: string, ctx: Ctx): BabyVerdict {
  const food = findBabyFood(name);
  const flat = squash(withoutAmount(name));
  if (food && ctx.bad.includes(food.id)) return { status: "stop", food, label: "반응 있었음", reason: "먹고 이상 반응이 있었던 재료예요. 의사와 상의하기 전에는 먹이지 않아요" };
  const allergic = [...new Set([...(food?.allergens ?? []), ...allergensInName(name)])].filter((a) => ctx.allergies.includes(a));
  if (allergic.length) {
    return { status: "stop", food, label: "알레르기", reason: `${allergic.map((a) => ALLERGENS[a]).join(", ")} 알레르기로 적어 두었는데 이 재료에 들어 있거나 들어 있을 수 있어요. 의사와 상의하기 전에는 먹이지 않아요` };
  }
  if (RAW_DISH.test(flat) || RAW_FISH.test(flat)) return RAW_STOP(food);
  if (!food) {
    if (PROCESSED.test(flat) && ctx.months < 36) return { status: "stop", food: null, label: "안 돼요", reason: "간이나 당이 든 가공식품이라 이유식에 쓰지 않아요" };
    if (HONEY_VARIETY.test(name.trim())) return { status: "unknown", food: null, label: "확인 필요", reason: "꿀이 든 것인지 품종 이름인지 확인해 주세요. 꿀은 돌 전에 절대 안 돼요" };
    return { status: "unknown", food: null, label: "확인 필요", reason: "이유식 자료에 없는 재료예요. 먹이기 전에 확인해 주세요" };
  }
  if (ctx.months < food.from) {
    return food.id === "honey"
      ? { status: "stop", food, label: "돌 전 금지", reason: "영아 보툴리누스증 위험이 있어 돌 전에는 절대 먹이지 않아요" }
      : { status: "later", food, label: `${food.from}개월부터`, reason: `${food.from}개월부터 먹일 수 있어요` };
  }
  if (RAW_COOK.test(flat)) return RAW_LIMIT(food);
  if (food.limit) return { status: "limit", food, label: "되도록 피해요", reason: food.note ?? "먹일 수 있는 시기여도 되도록 먹이지 않아요" };
  if (!ctx.ok.includes(food.id) && !["water", "formula", "breast_milk"].includes(food.id)) return { status: "new", food, label: "처음", reason: "처음 먹이는 재료예요. 한 번에 한 가지만, 며칠 지켜봐요" };
  return { status: "ok", food, label: "괜찮아요", reason: food.note ?? "먹여도 돼요" };
}

// ───────── 글(제목·만드는 법·팁·답)에 나온 재료

export type BabyHit = { word: string; verdict: BabyVerdict };

/** 다른 뜻으로 더 자주 쓰이는 이름 ("한 가지씩", "미소 지어요", "넣지 마요"). 문장에서는 재료로 보지 않는다 */
const AMBIGUOUS = new Set(["가지", "미소", "대하", "조기", "비타민", "소라", "사태", "은행", "마요", "당면", "양지", "생태", "잡곡"]);
/**
 * 재료 뒤의 말이 "넣지 않는다"는 뜻인지 본다. 사이에 올 수 있는 말(다른 재료, 조사, "아직·절대·돌 전에는")을 건너뛰며
 * 서술어까지 따라가고, 다른 말("넣고", "섞어")이 먼저 나오면 넣는 것으로 본다.
 * 뒤집힌 말("빼지 말고", "안 넣으면 맛이 없어요", "넣지 않아도 되지만 넣으면")은 넣는 것이다
 */
const NOT = new RegExp(`^(?:${[
  "(?:넣|쓰|쓰이|주|먹이|먹|사용하|더하|곁들이|하|타|뿌리|섞|추가하|추가되|첨가하|첨가되|가미하|입히|들어가|들어\\s*있|올리|얹|맞추|보|치|권하|권장하|추천하|필요하)지\\s*(?:않(?!으면|고는|고서는|을\\s*수)|말(?!고\\s*꼭)|마|못)",
  "안\\s*(?:들어가|넣|쓰|써|돼|되|된|됩|주|줘|먹|좋|맞|해|하|타)(?!으면|면|지|을\\s*수\\s*없)",
  "(?:넣으면|먹으면|주면|먹이면|쓰면|하면)\\s*(?:절대\\s*)?안\\s*(?:돼|되|된|됩|좋)", "못\\s*(?:먹|써|쓰)",
  "(?:(?:넣|쓸|할|줄|더할)[을]?\\s*)?필요(?:가|는|도)?\\s*(?:없|하지\\s*않)", "빼(?!지|면|도|먹|놓|기\\s*(?:아까|어려))", "뺀|뺐|뺍|빠[진졌]", "없(?!으면|다면|을|이는)", "말고",
  "(?:제외|생략)(?!하지|\\s*(?:가능|해도))", "(?:금지|금물)(?!가\\s*아니|는\\s*아니|은\\s*아니|이\\s*아니)", "피해|피하(?!지\\s*(?:말|마|않))|피합", "위험(?!하지\\s*않|이\\s*(?:없|적)|은\\s*없|성이\\s*(?:없|낮))",
  "일러(?!두|준|주)|이릅|이르(?:다|니|므|지만)", "해로(?:워|우니|우므|운)|해롭(?:습|다)", "나빠|나쁘(?!지)|나쁩", "아니(?!면)|아닌|아닙", "삼가", "(?:미루|미뤄|참아)", "(?:부담|무리)(?:[이가을를]|는|도)?\\s*(?:돼(?!지)|되(?=니|므|어|기|고|며|는|지만)|됩|될\\s*수|가(?=요|니|므|고|며|는|기|지만)|갑|갈\\s*수|줘|줄\\s*수|줍|주(?=니|므|고|며|는|기|어|지만)|커|큽|크(?=니|므|기)|예|라서|입니)", "보툴리누스(?![^.!?\\n]*(?:걱정|괜찮|없))",
  "(?:넣|하|뿌리|쓰)기\\s*전에?[^.!?\\n]*(?:덜어|떠|따로)", "조심(?:해요|하세요|해야|합니다|하는)",
].join("|")})`, "u");
/** 뒤집는 말: "안 넣는 게 좋지만 싱거우면 한 꼬집 넣어요", "안 되지만 아주 조금은 괜찮아요" */
const BUT = /(?:지만|는데|은데|으나|더라도|라지만)[\s,]+/u;
const STILL = /넣|얹|올리|올려|뿌려|뿌리|더하|더해|추가|타서|(?:조금|약간|소량|살짝|한\s*(?:방울|꼬집|번)|가끔)[^.!?\n]*(?:괜찮|돼요|됩니다|좋|먹)/u;
function turned(after: string): boolean {
  const m = BUT.exec(after);
  if (!m) return false;
  const c = after.slice(m.index + m[0].length);
  // 다시 빼라는 말이거나, 나중·어른 이야기면 그대로 "안 넣는다"
  if (!STILL.test(c) || /(?:넣|주|먹이|하|쓰)지\s*(?:않|말|마)|어른|(?:돌|개월)\s*(?:이|은|을)?\s*(?:지나|지난|이후|후|넘|뒤|부터)/u.test(c)) return false;
  // 다른 재료를 넣는다는 말이면 그 재료 이야기다 ("소금은 넣지 않지만 다시마로 감칠맛을 더해요")
  for (let i = 0; i < c.length; i++) { const n = nameAt(c, i); if (n && /^\s*(?:[를을]|으?로|은|는)/u.test(c.slice(i + n.length))) return false; }
  return !/(?:과일|채소|고기|육수|국물)(?:[를을은는]|로)/u.test(c);
}
/** 재료를 나란히 잇는 말. 이렇게 이어진 재료까지만 뒤의 "넣지 않아요"가 함께 걸린다 */
const AND = /^(?:[,·/、]|이나|또는|혹은|그리고|하고|이랑|랑|[과와나도]|[은는]\s*물론(?:이고)?|및)/u;
/** 앞 재료의 말을 끝맺는 조사. 이 뒤에 다른 재료가 나오면 부정은 그 재료의 것이다 ("꿀을 설탕 대신", "된장을 소금 없이") */
const CASE = /^(?:에게는?|한테는?|에는|에도|에서는|으로|[은는을를이가만에로])$/u;
/** "넣는다·안 넣는다" 사이에 와도 되는 말 */
const BETWEEN = new RegExp(`^(?:${[
  "[\\s()'\"~]+", "등(?:의|은|을|도)?|같은|류", "에게는?|한테는?|에는|에도|에서는|에|으로|로",
  "양념|조미료|가공식품|향신(?:료|\\s*(?:재료|채소))?|후추|액젓|다른|재료|성분|제품|것(?:은|을|도)?|건|걸|(?:단|짠)\\s*(?:것|맛)|신장|콩팥|소화|보툴리누스(?:균|증)|알레르기(?:가|이)?\\s*(?:있으니|있으면|있어서?|있으므로)|간|시럽|물엿|올리고당|단맛|짠맛|음료|음식|이유식|아기|영아|아이|우리", "절대로?|아직(?:은)?|따로|전혀|모두|다(?=\\s)|되도록|가급적|아예|굳이|일부러|너무|일찍|세게|강하게|조금도|하나도|일절|일체|한\\s*(?:톨|방울|꼬집|숟가락|스푼|알)도",
  "(?:생후\\s*)?(?:돌|두\\s*돌|\\d+\\s*개월)\\s*(?:이전|전|까지|미만)?(?:에는|에|까지는|까지|은|는|엔)?", "지금은?|이\\s*시기(?:에는|엔|에)?|초기(?:에는|엔)?", "[은는을를이가만]",
].join("|")})`, "u");
/** "꿀 대신"은 빼는 것이지만 "꿀을 대신 넣어요"는 넣는 것이다 */
const INSTEAD = /^\s*(?:대신|없이(?!는))/u;
/** 굳기·크기를 빗댄 말 ("두부 정도로", "요구르트처럼"). "우유 정도 넣어요"는 넣는 것이다 */
const LIKE = /^\s*(?:처럼|같은\s*(?:농도|굳기|질감|느낌)|같이(?!\s*(?:넣|섞|끓|갈|먹|주|곁|볶|찌|삶))|모양|(?:정도(?!는)|만큼|크기|굵기)(?!\s*(?:만큼|만|씩)?\s*(?:넣|뿌|섞|더))|만\s*한|만\s*하게|농도|굳기|질감|알레르기|알러지)/u;
/** "소금은 돌 이후에", "우유는 13개월부터": 나중 이야기. 말한 때가 표보다 이르면("꿀은 6개월부터") 그대로 잡는다 */
const LATER = /^(?:\s*간)?(?:은|는|을|를|이|가|도)?\s*(?:생후\s*|적어도\s*|최소\s*|만\s*)?(?:(두\s*돌|돌)|(\d{1,2})\s*(개월|세|살))\s*(?:이|은|을)?\s*(?:지나|지난|이후(?!라지만)|후에|후부터|부터|넘|뒤)/u;
const saidLater = (rest: string, from: number): boolean => {
  const m = LATER.exec(rest);
  return !!m && (m[1] ? (m[1] === "돌" ? 13 : 24) : Number(m[2]) * (m[3] === "개월" ? 1 : 12) + (m[3] === "개월" ? 0 : 1)) >= from;
};
/** 씻는 데 쓰는 소금·식초 ("식초를 탄 물에 담갔다가 헹궈요") */
const WASH = /^\s*(?:[을를]?\s*(?:탄|푼)\s*물|물|[을를]?\s*(?:뿌려|뿌리고))?(?:로|으로|에)?\s*(?:(?:살살|박박|깨끗이|바락바락|잘|겉을|껍질을|한\s*번|\d+분)\s*)*(?:문질|문지르|비벼|씻|헹|담가|담갔|담그|해감)/u;
/** 간을 한다는 말 ("마지막에 간을 맞춰요"). "간하기 전에 덜어요"는 아기 몫을 먼저 빼는 말이다 */
const SEASONING = /(?:^|[^\p{L}])(간(?:(?:을|은|도)\s*(?:살짝\s*|약하게\s*|조금\s*|약간\s*)?(?=맞|하(?!지|기\s*전)|해|보(?!지)|세|약|더)|(?=맞추|맞춰|해요|해\s|하세요|한다|합니다)))/gu;
/** 표에 없는 단맛·간·감칠맛 재료 */
const FLAVOR = /올리고당|물엿|조청|시럽|(?:매실|유자|생강|레몬|사과|배|딸기|자몽|오미자|도라지|모과|대추)청(?![가-힣]{0,1}[경주소])|액젓|참치액|다시다|미원|msg|치킨\s?스톡|스톡|부이용|맛소금|조미료|굴\s?소스|케첩|케찹|머스터드|드레싱|스테비아|알룰로스|아가베|흑당|원당|sugar|salt|햄|맛술|미림|쯔유|사골\s?(?:국물|육수|곰탕)|연두(?!부|색|빛)|코인\s?육수|육수\s?한\s?알|슈[가거]\s?파우더|후추|후춧가루|라면\s?스프/gu;
/** 덜 익히거나 날로 주는 말 (고기·생선·알 이야기일 때만) */
const UNDERDONE = /(?:노른자|속)(?:가|이)\s*흐르(?:게|도록)|날것(?:으로|\s*그대로|인\s*채)|날로\s*(?:먹|주|올)|(?:반만|겉만|덜)\s*(?:살짝\s*)?익(?=혀|힌\s*채|히고|혀서|은\s*채)/gu;
const ANIMAL = /소고기|쇠고기|한우|고기|닭|오리|연어|참치|생선|새우|오징어|조개|굴|달걀|계란|노른자|흰자/u;
/** 어른 몫 이야기 ("어른 것은 소금으로 간해요"). 아기도 먹는다는 말이 섞이면 아니다 */
const ADULT = /어른(?:들)?\s*(?:것|거|몫|용|은|께|요리|음식|국|접시|그릇|이\s*먹을)|가족(?:용|\s*것)|(?:남은|나머지)\s*(?:것|음식|국|양념|분량)/u;
const adultOnly = (sentence: string) => ADULT.test(sentence) && !/(?:아기|아이|아가)(?:도|에게|한테|가|는|랑)(?!\s*먹을)/u.test(sentence);

const TEXT_NAMES = [...new Set(BABY_FOODS.flatMap((f) => [f.name, ...f.aliases]).flatMap((n) => { const p = n.replace(/\(.*?\)/g, "").trim().toLowerCase(); return [p, p.replace(/\s+/g, "")]; }))]
  .filter((n) => n.length >= 2 && !/[·]/.test(n)).sort((a, b) => b.length - a.length);
const nameAt = (t: string, i: number): string | null => TEXT_NAMES.find((n) => t.startsWith(n, i)) ?? null;

/** 글에 나온 음식 이름 (표에 있는 두 글자 이상) */
export function foodNamesIn(text: string): string[] {
  const t = maskIdioms(plain(text).toLowerCase());
  const out: string[] = [];
  for (let i = 0; i < t.length;) { const n = nameAt(t, i); if (n) out.push(n); i += n?.length ?? 1; }
  return out;
}

/** 이 자리 뒤의 말이 "넣지 않는다"는 뜻인가 ("소금, 간장, 설탕 등은 넣지 않아요"처럼 이어지면 끝까지 따라간다) */
function negated(t: string, end: number): boolean {
  const stop = /[.!?。\n]/.exec(t.slice(end, end + 400))?.index;
  let rest = t.slice(end, stop == null ? end + 400 : end + stop);
  // "밀가루는", "견과류는", "계란물은": 낱말에 붙은 꼬리는 재료의 일부다
  rest = rest.replace(/^(?:가루|류|물)(?=[^가-힣]|[은는을를이가도와과만]|\s|대신|없이|로)/u, "");
  const instead = (r: string) => { const m = INSTEAD.exec(r); return m ? { yes: !turned(r.slice(m[0].length)) } : null; };
  const first = instead(rest);
  if (first) return first.yes;
  let linked = true;
  for (let i = 0; i < 80 && rest; i++) {
    const not = NOT.exec(rest);
    if (not) return !turned(rest.slice(not[0].length));
    // 조사 "나·이·가"로 시작하는 재료 이름도 있어 이름을 먼저 본다
    const name = [nameAt(rest, 0), /^꿀/.exec(rest)?.[0], FLAVOR_AT.exec(rest)?.[0]].reduce((a, x) => ((x?.length ?? 0) > (a?.length ?? 0) ? x : a), null);
    if (name) {
      if (!linked) return false;
      rest = rest.slice(name.length);
      const next = instead(rest);
      if (next) return next.yes;
      continue;
    }
    const and = AND.exec(rest)?.[0];
    const skip = and ?? BETWEEN.exec(rest)?.[0];
    if (!skip) return false;
    if (and) linked = true;
    else if (CASE.test(skip)) linked = false;
    rest = rest.slice(skip.length);
  }
  return false;
}
const FLAVOR_AT = new RegExp(`^(?:${FLAVOR.source})`, "u");

/**
 * 글에 아기에게 안 되는 재료가 "넣는 것"으로 나오는지 본다. AI가 재료 목록에는 안 적고 만드는 법에만 적는 일을 막는다.
 * known: 이미 재료 목록에서 따로 판정한 이름들 (그 말은 다시 보지 않는다. 알레르기·꿀·날것은 그래도 본다)
 * title: 제목이면 헷갈리는 이름("가지죽")도 재료로 본다
 */
export function scanBabyText(text: string, ctx: Ctx, o: { known?: string[]; title?: boolean } = {}): BabyHit[] {
  const t = maskIdioms(plain(text).toLowerCase());
  const known = (o.known ?? []).map((n) => squash(withoutAmount(n)));
  const chicken = known.some((k) => findBabyFood(k)?.id === "chicken_breast");
  const hits = new Map<string, BabyHit>();
  const add = (word: string, verdict: BabyVerdict) => {
    const k = verdict.food?.id ?? verdict.label + word;
    // 같은 이유로 이미 잡은 말의 일부("밀"과 "밀가루")는 한 번만
    if (hits.has(k) || [...hits.values()].some((h) => h.verdict.label === verdict.label && (h.word.includes(word) || word.includes(h.word)))) return;
    hits.set(k, { word: word.trim(), verdict });
  };
  const sentence = (at: number) => { const from = Math.max(...[".", "!", "?", "\n"].map((c) => t.lastIndexOf(c, at - 1))) + 1; return t.slice(from, from + (/[.!?\n]/.exec(t.slice(from))?.index ?? t.length)); };
  const skip = (end: number, from = Infinity) => LIKE.test(t.slice(end, end + 20)) || negated(t, end) || saidLater(t.slice(end, end + 24), from);
  /** 월령·간 때문에 막는 것은 어른 몫 이야기면 넘어간다. 알레르기는 같은 부엌이라 넘기지 않는다 */
  const forBaby = (at: number) => !adultOnly(sentence(at));

  // 꿀: 가장 위험해서 이름표와 따로 본다
  for (const m of t.matchAll(new RegExp(HONEY.source, "g"))) {
    const v = checkName("꿀", ctx);
    if (v.status !== "ok" && v.status !== "new" && !skip(m.index + m[0].length, 12)) add("꿀", v);
  }
  // 적어 둔 알레르기
  for (const id of ctx.allergies) {
    if (!Object.hasOwn(ALLERGENS, id)) continue;
    for (const m of findAllergenWords(t, id as AllergenId)) {
      if (!skip(m.at + m.word.length)) add(m.word, { status: "stop", food: null, label: "알레르기", reason: `${ALLERGENS[id as AllergenId]} 알레르기로 적어 두었어요. 의사와 상의하기 전에는 먹이지 않아요` });
    }
  }
  // 날것·덜 익힌 것
  for (const m of t.matchAll(new RegExp(RAW_DISH.source, "g"))) {
    const end = m.index + m[0].length;
    if (!skip(end) && !(RAW_EGG.test(m[0]) && COOKED.test(t.slice(end))) && forBaby(m.index)) add(m[0], RAW_STOP(null));
  }
  for (const m of t.matchAll(UNDERDONE)) if (ANIMAL.test(sentence(m.index)) && forBaby(m.index) && !negated(t, m.index + m[0].length)) add(m[0], RAW_STOP(null));
  // 간·단맛: 표에 없는 이름도 막는다
  const season: BabyVerdict = { status: "limit", food: null, label: "간·단맛", reason: "두 돌 전에는 간이나 단맛을 더하지 않아도 괜찮아요" };
  for (const m of t.matchAll(FLAVOR)) {
    const v = checkName(m[0], ctx);
    if (forBaby(m.index) && !skip(m.index + m[0].length) && !known.some((k) => k.includes(squash(m[0])))) add(m[0], ["stop", "later", "limit"].includes(v.status) ? v : season);
  }
  for (const m of t.matchAll(SEASONING)) {
    const at = m.index + m[0].length - m[1].length;
    if (forBaby(at) && !negated(t, at + m[1].length)) add("간", season);
  }
  // 표에 있는 이름: 가장 긴 이름부터 맞춰 "애호박"의 "호박", "깨소금"의 "소금"을 따로 세지 않는다
  for (let i = 0; i < t.length;) {
    const n = nameAt(t, i);
    if (!n) { i++; continue; }
    const at = i, end = i + n.length;
    // "참치액"의 참치처럼 더 긴 양념 이름의 일부면 위에서 이미 봤다
    const longer = FLAVOR_AT.exec(t.slice(i, i + 12))?.[0].length ?? 0;
    i = Math.max(end, i + longer);
    if (longer > n.length) continue;
    // "영양잡곡죽"의 잡곡은 쌀·보리·콩처럼 재료 목록에 풀어 적혀 있다
    if (AMBIGUOUS.has(n) && (!o.title || n === "잡곡")) continue;
    const flat = squash(n);
    if (known.some((k) => k.includes(flat)) || (chicken && (flat === "닭고기" || flat === "닭"))) continue;
    const v = checkName(n, ctx);
    if (v.status !== "stop" && v.status !== "later" && v.status !== "limit") continue;
    if ((v.food?.id === "salt" || v.food?.id === "vinegar") && WASH.test(t.slice(end, end + 30))) continue;
    if (v.label !== "알레르기" && v.label !== "반응 있었음" && !forBaby(at)) continue;
    if (!skip(end, v.status === "later" ? v.food!.from : undefined)) add(n, v);
  }
  return [...hits.values()];
}

/**
 * 새 재료를 며칠 지켜볼까. 자료(339·347·350쪽)는 첫 달 7일, 그 뒤 3일, 조개 5일이다.
 * 만 6개월이 지나면 첫 달이어도 3일로 본다: 재료마다 7일이면 철분이 든 고기가 그만큼 늦어진다 (질병관리청 "며칠", CDC·미국소아과학회 3~5일)
 */
export function watchDays(food: BabyFood | null, startedAt: string | null, today: string, birth?: string): number {
  if (food?.group === "조개류") return 5;
  if (birth && babyMonths(birth, today) >= 6) return 3;
  if (!startedAt || daysBetween(startedAt, today) < 30) return 7;
  return 3;
}
/** 그날 시작한 재료를 모두 며칠 지켜보는가. 지켜보는 동안 만 6개월이 되면 남은 날도 짧은 쪽으로 (고기가 늦어지지 않게) */
export function watchSpan(food: BabyFood | null, startedAt: string | null, from: string, birth?: string): number {
  const full = watchDays(food, startedAt, from, birth);
  for (let n = 1; birth && n < full; n++) {
    const d = addDays(from, n);
    if (babyMonths(birth, d) >= 6 && n >= watchDays(food, startedAt, d, birth)) return n;
  }
  return full;
}

// ───────── 레시피

export type BabyRecipeCheck = {
  /** 이 레시피를 먹일 수 있는 가장 이른 월령 */
  from: number;
  /** 지금 먹이면 안 되는 이유가 되는 재료 (빼도 되는 재료는 제외) */
  blockers: { name: string; verdict: BabyVerdict }[];
  /** 지금은 빼고 만들어야 하는 선택 재료 */
  skip: { name: string; verdict: BabyVerdict }[];
  /** 먹일 수 있는 시기지만 되도록 피하는 재료 (간·당·가공식품, 꼭 익혀야 하는 생물) */
  limit: { name: string; verdict: BabyVerdict }[];
  /** 자료에 없는 재료 */
  unknown: string[];
  /** 처음 먹이는 재료 */
  fresh: { id: string; name: string }[];
};
type Ing = Pick<Ingredient, "name"> & { optional?: boolean; strained?: boolean };

export function checkBabyIngredients(ings: Ing[], ctx: BabyContext, base = 4): BabyRecipeCheck {
  const out: BabyRecipeCheck = { from: base, blockers: [], skip: [], limit: [], unknown: [], fresh: [] };
  for (const i of ings) {
    const v = checkBabyFood(i.name, ctx);
    // 우려서 건져 내는 재료는 월령을 따로 보지 않되, 알레르기·이상 반응은 그대로 본다
    if (i.strained && (v.status === "later" || v.status === "limit" || v.status === "unknown")) continue;
    if (v.food && !i.optional && !i.strained) out.from = Math.max(out.from, v.food.from);
    if (v.status === "stop" || v.status === "later") (i.optional ? out.skip : out.blockers).push({ name: i.name, verdict: v });
    else if (v.status === "limit") out.limit.push({ name: i.name, verdict: v });
    else if (v.status === "unknown") out.unknown.push(i.name);
    else if (v.status === "new" && v.food && !out.fresh.some((x) => x.id === v.food!.id)) out.fresh.push({ id: v.food.id, name: v.food.name });
  }
  return out;
}

/**
 * AI 이유식에 표에 없는 재료가 있을 때 막아야 하는가. 알레르기가 있거나, 이상 반응이 있던 재료가 이름에 보이거나, 이름에 알레르기 유발 재료가 드러나면
 * ("아몬드버터") 막고, 아보카도·오트밀처럼 표에만 없는 재료는 보여 주되 확인하라고 적는다
 */
export function blockUnknown(name: string, ctx: Ctx): boolean {
  const n = squash(name);
  return ctx.allergies.length > 0 || allergensInName(name).length > 0
    || ctx.bad.some((id) => { const f = BY_ID.get(id); return !!f && [f.name, ...f.aliases].some((a) => n.includes(squash(a))); });
}

export type BabyReview = {
  /** 지금 먹이면 안 되는 것 */
  bad: BabyHit[];
  /** 되도록 피하는 것 */
  caution: BabyHit[];
  /** 표에 없어 판단할 수 없는 것 */
  unknown: string[];
};
/** 레시피 전체(제목·재료·만드는 법)를 본다. notes: 재료 메모·팁도 함께 볼 때 */
export function reviewBabyRecipe(r: { title?: string; ingredients: Ing[]; steps?: { text: string }[]; notes?: string[] }, ctx: BabyContext): BabyReview {
  const c = checkBabyIngredients(r.ingredients, ctx);
  const known = r.ingredients.map((i) => i.name);
  const out: BabyReview = { bad: [...c.blockers, ...c.skip].map((x) => ({ word: x.name, verdict: x.verdict })), caution: c.limit.map((x) => ({ word: x.name, verdict: x.verdict })), unknown: c.unknown };
  const seen = new Set([...out.bad, ...out.caution].map((x) => x.verdict.food?.id).filter(Boolean));
  const text = [...(r.title ? scanBabyText(r.title, ctx, { known, title: true }) : []), ...[...(r.steps ?? []).map((s) => s.text), ...(r.notes ?? [])].flatMap((x) => scanBabyText(x, ctx, { known }))];
  for (const h of text) {
    const k = h.verdict.food?.id ?? h.word;
    if (seen.has(k)) continue;
    seen.add(k);
    (h.verdict.status === "limit" ? out.caution : out.bad).push(h);
  }
  return out;
}

const KIND_FROM: Record<BabyRecipe["kind"], number> = { early: 4, mid: 7, late: 10, done: 13, toddler: 16, broth: 6, water: 7 };
export function checkBabyRecipe(r: BabyRecipe, ctx: BabyContext): BabyRecipeCheck {
  return checkBabyIngredients(r.ingredients, ctx, r.bookFrom ?? KIND_FROM[r.kind]);
}
/** 지금 먹일 수 있는가 (단계가 지났어도 먹일 수 있다) */
export const babyRecipeReady = (c: BabyRecipeCheck, months: number): boolean => months >= c.from && c.blockers.length === 0;

/** 자료 레시피 → 내 레시피로 저장할 모양 */
export function babyRecipeDraft(r: BabyRecipe): RecipeDraft {
  return {
    title: r.title,
    source: { type: "text", title: `이유식 자료 ${r.page}쪽` },
    servingsBase: 1,
    timeMinutes: null,
    difficulty: "쉬움",
    tags: ["이유식", KIND_LABEL[r.kind].split(" ")[0]],
    ingredients: r.ingredients.map(({ strained, ...i }) => ({ ...i, ...(strained ? { note: [i.note, "우려서 건져요"].filter(Boolean).join(", ") } : {}) })),
    steps: r.steps.map((text, i) => ({ order: i + 1, text, minutes: null, ingredientKeys: [] })),
    tips: [r.tip, r.unsure].filter((x): x is string => !!x),
  };
}
export const isBabyRecipe = (tags: readonly string[]): boolean => tags.some((t) => t.replace(/^#/, "") === "이유식");

export const allergenList = Object.entries(ALLERGENS).map(([id, label]) => ({ id: id as AllergenId, label }));
