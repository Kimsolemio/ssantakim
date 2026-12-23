/**
 * 이유식 판정: 월령·알레르기·먹어 본 재료로 "지금 먹여도 되는가"를 정한다.
 * 요리조리 화면·AI 서버·아이하루가 모두 이 파일 하나를 쓴다 (규칙이 갈라지지 않게).
 */
import { provisionalKey } from "../keys";
import { foodBaseName } from "../matching";
import type { Ingredient, RecipeDraft } from "../schemas";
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

/** 이름 앞에 붙어도 되는 말 / 뒤에 붙어도 같은 재료인 말 */
const TAIL = /^(살|잎|채|즙|퓌레|퓨레|큐브|가루|국물|육수|다짐|다진것|조각|토막|슬라이스)$/;
/** 가공식품: 자료의 재료 이름이 들어 있어도 그 재료로 보지 않는다 */
const PROCESSED = /(주스|쥬스|즙음료|칩|스낵|과자|쿠키|크래커|사탕|캔디|시럽|조청|물엿|올리고당|아이스크림|빙과|콜라|사이다|탄산|에이드|음료|커피|라떼|맥주|소주|와인|막걸리|라면|돈까스|돈가스|튀김|만두|도넛|액젓|젓갈|장아찌|피클|드레싱|양념장|조미료|다시다|스톡|떡|핫도그|피자|통조림|샐러드|초코우유|딸기우유|바나나우유|커피우유|가공유|볶음밥|김밥|도시락|훈제|햄$)/;
/** 꿀이 든 것. "꿀고구마"처럼 품종 이름인 것은 빼고 */
const HONEY = /꿀(?!고구마|사과|참외|배$|수박|호박|밤|귤|복숭아|자두)|허니/;

/** 앞에 다른 말이 붙으면 다른 식품이 되는 것 (체다치즈, 크림치즈) */
const EXACT_ONLY = new Set(["baby_cheese", "bread", "jelly"]);

/** 재료 이름을 표에서 찾는다. 확실하지 않으면 null (모르는 재료) */
export function findBabyFood(name: string): BabyFood | null {
  const n = squash(name);
  if (!n) return null;
  if (HONEY.test(n)) return BY_ID.get("honey")!;
  const exact = BY_NAME.get(n) ?? BY_NAME.get(squash(foodBaseName(name)));
  if (exact) return exact;
  if (PROCESSED.test(n)) return null;
  for (const a of NAMES) {
    if (n.length <= a.length) continue;
    // "국산한우안심" 처럼 끝이 재료 이름이거나, "대구살"처럼 뒤에 손질 말만 붙은 것
    if (n.endsWith(a)) { const f = BY_NAME.get(a)!; return EXACT_ONLY.has(f.id) ? null : f; }
    const i = n.indexOf(a);
    if (i >= 0 && TAIL.test(n.slice(i + a.length))) return BY_NAME.get(a)!;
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

export function checkBabyFood(name: string, ctx: Pick<BabyContext, "months" | "allergies" | "ok" | "bad">): BabyVerdict {
  const food = findBabyFood(name);
  if (!food) {
    const processed = PROCESSED.test(squash(name));
    return processed && ctx.months < 36
      ? { status: "stop", food: null, label: "안 돼요", reason: "간이나 당이 든 가공식품이라 이유식에 쓰지 않아요" }
      : { status: "unknown", food: null, label: "확인 필요", reason: "이유식 자료에 없는 재료예요. 먹이기 전에 확인해 주세요" };
  }
  if (ctx.bad.includes(food.id)) return { status: "stop", food, label: "반응 있었음", reason: "먹고 이상 반응이 있었던 재료예요. 의사와 상의하기 전에는 먹이지 않아요" };
  if (food.allergen && ctx.allergies.includes(food.allergen)) return { status: "stop", food, label: "알레르기", reason: `${ALLERGENS[food.allergen]} 알레르기로 적어 둔 재료예요. 의사와 상의하기 전에는 먹이지 않아요` };
  if (ctx.months < food.from) {
    return food.id === "honey"
      ? { status: "stop", food, label: "돌 전 금지", reason: "영아 보툴리누스증 위험이 있어 돌 전에는 절대 먹이지 않아요" }
      : { status: "later", food, label: `${food.from}개월부터`, reason: `${food.from}개월부터 먹일 수 있어요` };
  }
  if (food.limit) return { status: "limit", food, label: "되도록 피해요", reason: food.note ?? "먹일 수 있는 시기여도 되도록 먹이지 않아요" };
  if (!ctx.ok.includes(food.id) && food.id !== "water" && food.id !== "formula") return { status: "new", food, label: "처음", reason: "처음 먹이는 재료예요. 한 번에 한 가지만, 며칠 지켜봐요" };
  return { status: "ok", food, label: "괜찮아요", reason: food.note ?? "먹여도 돼요" };
}

/** 새 재료를 며칠 지켜볼까 (339·347·350쪽) */
export function watchDays(food: BabyFood | null, startedAt: string | null, today: string): number {
  if (food?.group === "조개류") return 5;
  if (!startedAt || daysBetween(startedAt, today) < 30) return 7;
  return 3;
}

// ───────── 레시피

export type BabyRecipeCheck = {
  /** 이 레시피를 먹일 수 있는 가장 이른 월령 */
  from: number;
  /** 지금 먹이면 안 되는 이유가 되는 재료 (빼도 되는 재료는 제외) */
  blockers: { name: string; verdict: BabyVerdict }[];
  /** 지금은 빼고 만들어야 하는 선택 재료 */
  skip: { name: string; verdict: BabyVerdict }[];
  /** 자료에 없는 재료 */
  unknown: string[];
  /** 처음 먹이는 재료 */
  fresh: { id: string; name: string }[];
};
type Ing = Pick<Ingredient, "name"> & { optional?: boolean; strained?: boolean };

export function checkBabyIngredients(ings: Ing[], ctx: BabyContext, base = 4): BabyRecipeCheck {
  const out: BabyRecipeCheck = { from: base, blockers: [], skip: [], unknown: [], fresh: [] };
  for (const i of ings) {
    const v = checkBabyFood(i.name, ctx);
    // 우려서 건져 내는 재료는 월령을 따로 보지 않되, 알레르기·이상 반응은 그대로 본다
    if (i.strained && (v.status === "later" || v.status === "limit" || v.status === "unknown")) continue;
    if (v.food && !i.optional && !i.strained) out.from = Math.max(out.from, v.food.from);
    if (v.status === "stop" || v.status === "later") (i.optional ? out.skip : out.blockers).push({ name: i.name, verdict: v });
    else if (v.status === "unknown") out.unknown.push(i.name);
    else if (v.status === "new" && v.food && !out.fresh.some((x) => x.id === v.food!.id)) out.fresh.push({ id: v.food.id, name: v.food.name });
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
