import { describe, expect, it } from "vitest";
import {
  ALLERGENS, BABY_FOODS, BABY_RECIPES, BabyProfile, babyRecipeReady, checkBabyFood, checkBabyRecipe, decodeBabyLink, encodeBabyLink, findBabyFood, reviewBabyRecipe, scanBabyText,
  type AllergenId, type BabyContext,
} from "../src/index";

const ctx = (months: number, o: Partial<BabyContext> = {}): BabyContext => ({ months, allergies: [], ok: [], bad: [], ...o });
const st = (name: string, months: number, o: Partial<BabyContext> = {}) => checkBabyFood(name, ctx(months, o)).status;
const words = (text: string, months: number, o: Partial<BabyContext> = {}) => scanBabyText(text, ctx(months, o)).map((h) => h.word);

describe("알레르기: 들어 있을 수 있으면 막는다", () => {
  const HIDDEN: Record<AllergenId, string> = {
    egg: "달걀,계란말이,난황,마요네즈,식빵,카스텔라,푸딩,어묵,게맛살,메추리알",
    milk: "우유,크림치즈,체다치즈,버터,분유물,카레,초콜릿,푸딩,플레인 요구르트,케이크",
    wheat: "밀가루,소면,간장,된장,고추장,쌈장,미소,메밀국수,통밀빵,식빵,어묵,게맛살,카레,굴소스",
    soy: "두부,된장,미소,고추장,쌈장,간장,콩나물,두유,비지,불고기,콩기름,검은콩",
    peanut: "땅콩,땅콩버터,땅콩잼,땅콩두부,땅콩우유,땅콩기름",
    treenut: "호두,아몬드버터,아몬드밀크,누텔라,캐슈넛,잣죽,호두기름,밤,생밤,깐 밤",
    fish: "대구살,참치캔,어묵,게맛살,멸치 국물,김치,백김치,액젓,해물 국물,가쓰오부시",
    crustacean: "새우,새우젓,새우살완자,새우두부,게살,게맛살,김치,백김치,해물 국물,꽃게",
    shellfish: "바지락,굴,생굴,꼬막,낙지,오징어,굴소스,해물 국물",
    buckwheat: "메밀국수,메밀가루,메밀전병,메밀묵,막국수",
    sesame: "참깨,깨소금,참기름,검은깨,흑임자",
    fuzzy: "복숭아,복숭아잼,황도",
    corn: "옥수수,콘플레이크,스위트콘,옥수수전분",
    kiwi: "키위,골드키위,참다래",
    pork: "돼지고기,햄,소시지,돈까스,베이컨,삼겹살",
  };
  it.each(Object.entries(HIDDEN))("%s", (id, list) => {
    for (const name of list.split(",")) expect([name, st(name, 30, { allergies: [id] })]).toEqual([name, "stop"]);
  });
  it("이름이 비슷할 뿐인 재료는 막지 않는다", () => {
    for (const [name, id] of [["들깨", "sesame"], ["들기름", "sesame"], ["완두콩", "soy"], ["강낭콩", "soy"], ["밤고구마", "treenut"], ["메밀가루", "sesame"], ["쌀국수", "wheat"], ["모유", "milk"], ["땅콩호박", "milk"]] as const) {
      expect([name, st(name, 30, { allergies: [id] })]).not.toEqual([name, "stop"]);
    }
  });
  it("표의 재료는 이름에 드러난 알레르기 재료를 빠뜨리지 않고, 모든 표시가 실제 목록에 있다", () => {
    for (const f of BABY_FOODS) for (const a of f.allergens) expect(Object.hasOwn(ALLERGENS, a)).toBe(true);
  });
  it("대두·밀 알레르기면 장류가 든 레시피는 '돼요'가 아니다", () => {
    for (const id of ["soy", "wheat"]) {
      const ready = BABY_RECIPES.filter((r) => babyRecipeReady(checkBabyRecipe(r, ctx(30, { allergies: [id] })), 30));
      expect(ready.length).toBeGreaterThan(10);
      expect(ready.filter((r) => r.ingredients.some((i) => !i.optional && /된장|간장|고추장|미소/.test(i.name))).map((r) => r.title)).toEqual([]);
    }
  });
});

describe("다른 식품을 비슷한 재료로 보지 않는다", () => {
  it.each(["막국수", "아몬드버터", "호두버터", "참깨버터", "아몬드우유", "땅콩우유", "땅콩기름", "땅콩두부", "계란두부", "새우두부", "치즈두부", "계란국수"])("%s", (n) => {
    expect(findBabyFood(n)).toBeNull();
    expect(["ok", "new"]).not.toContain(st(n, 30));
  });
  it.each([["국산콩두부", "tofu"], ["풀무원 두부", "tofu"], ["유기농 우유", "milk"], ["무염버터", "butter"], ["생표고버섯", "shiitake"], ["소고기 안심", "beef"], ["돼지 안심", "pork"], ["닭 안심", "chicken_breast"], ["두부 1/2모", "tofu"], ["감자(중)", "potato"], ["다진 소고기 30g", "beef"]])("%s 은 그대로 알아본다", (n, id) => {
    expect(findBabyFood(n)?.id).toBe(id);
  });
});

describe("날것", () => {
  it.each(["참치회", "연어회", "광어회", "생굴", "날달걀", "생달걀", "날계란", "반숙란", "육회", "훈제연어"])("%s 은 개월 수와 상관없이 막는다", (n) => { for (const m of [8, 14, 40]) expect(["stop", "later"]).toContain(st(n, m)); expect(st(n, 40)).toBe("stop"); });
  it("생물은 익혀야 한다고 알리고, 이름에만 '생'이 붙은 것은 그대로 둔다", () => {
    for (const n of ["생연어", "생새우", "생오징어"]) expect(checkBabyFood(n, ctx(40))).toMatchObject({ status: "limit", label: "꼭 익혀서" });
    for (const n of ["생우유", "생태", "생조기", "생미역"]) expect(st(n, 40)).toBe("new");
  });
});

describe("괄호와 양", () => {
  it("괄호 안의 꿀·소금도 본다", () => {
    expect(st("사과퓌레(꿀 첨가)", 8)).toBe("stop");
    expect(st("플레인 요구르트(꿀)", 11)).toBe("stop");
    expect(st("육수(소금 간)", 8)).toBe("later");
    expect(st("감자(껍질 벗긴 것)", 8)).toBe("new");
  });
  it("뒤에 양이 붙어도 알아본다", () => {
    for (const n of ["소금 약간", "소금 1꼬집", "소금 2g", "간장 1/2큰술"]) { expect(st(n, 8)).toBe("later"); expect(st(n, 14)).toBe("limit"); }
    expect(st("설탕 1큰술", 14)).toBe("later");
  });
});

describe("글에서 찾기", () => {
  it.each([
    ["꿀을 1큰술 넣고 섞어요.", 10, ["꿀"]], ["땅콩버터를 살짝 발라요.", 10, ["땅콩버터"]], ["물에 소금을 약간 넣고 데쳐요.", 8, ["소금"]],
    ["소금을 넣고 간장은 넣지 않아요.", 10, ["소금"]], ["꿀을 넣으면 맛있어요.", 8, ["꿀"]], ["꿀은 6개월부터 먹여도 돼요.", 8, ["꿀"]], ["날달걀을 얹어요.", 30, ["날달걀"]],
    ["소금 없으면 간장을 넣어요.", 8, ["소금", "간장"]],
  ] as [string, number, string[]][])("잡는다: %s", (t, m, w) => expect(words(t, m)).toEqual(w));
  it.each([
    ["꿀은 넣지 않아요.", 10], ["소금, 간장, 설탕은 넣지 않아요.", 10], ["꿀 대신 배즙을 넣어요.", 10], ["꿀 없이 만들어요.", 8], ["꿀을 넣으면 안 돼요.", 8], ["돌 전에는 꿀을 절대 먹이지 마세요.", 8],
    ["소금으로 문질러 씻어요.", 8], ["두부 정도로 무르게 익혀요.", 5], ["한 가지씩 넣어요.", 5], ["간을 하지 않아요.", 8], ["꿀은 돌 이후부터 먹여요.", 8], ["우유는 13개월부터 마셔요.", 8], ["생달걀을 풀어 끓는 물에 익혀요.", 30],
  ] as [string, number][])("잡지 않는다: %s", (t, m) => expect(words(t, m)).toEqual([]));
  it("알레르기 재료는 글에서도 잡고, 다른 뜻의 말은 지나친다", () => {
    expect(words("마지막에 버터를 넣어요.", 30, { allergies: ["milk"] })).toEqual(["버터"]);
    expect(words("밀가루를 뿌려요.", 30, { allergies: ["wheat"] })).toHaveLength(1);
    expect(words("깨끗이 씻어 부드럽게 익혀요. 밤새 불려요. 굴려 가며 식혀요.", 30, { allergies: ["sesame", "treenut", "crustacean", "shellfish"] })).toEqual([]);
  });
  it("재료 목록에 없는데 만드는 법에만 나오는 재료를 찾는다", () => {
    const r = reviewBabyRecipe({ title: "고구마죽", ingredients: [{ name: "쌀" }, { name: "고구마" }], steps: [{ text: "고구마를 쪄요." }, { text: "꿀을 조금 넣어 섞어요." }] }, ctx(9));
    expect(r.bad.map((h) => h.word)).toEqual(["꿀"]);
  });
  it("자료 레시피는 제 개월 수에서 만드는 법 때문에 막히지 않는다", () => {
    for (const r of BABY_RECIPES) {
      const c = checkBabyRecipe(r, ctx(40));
      const at = ctx(c.from);
      const own = new Set(checkBabyRecipe(r, at).skip.map((x) => x.name));
      const v = reviewBabyRecipe({ title: r.title, ingredients: r.ingredients, steps: r.steps.map((text) => ({ text })) }, at);
      expect([r.title, v.bad.filter((h) => !own.has(h.word)).map((h) => h.word)]).toEqual([r.title, []]);
    }
  });
});

describe("기록이 깨져도 알레르기를 잃지 않는다", () => {
  it("한 줄이 깨지면 그 줄만 버리고, 이상 반응 기록은 남긴다", () => {
    const p = BabyProfile.parse({ name: "", birth: "2025-01-10", startedAt: "엉뚱", allergies: ["egg", 3], tried: { potato: { name: "감자", firstAt: "2025-06-01", result: "ok" }, rice: { name: "쌀" }, apple: { name: "사과", firstAt: "?", result: "bad" } } });
    expect(p.allergies).toEqual(["egg"]);
    expect(p.startedAt).toBeNull();
    expect(Object.keys(p.tried).sort()).toEqual(["apple", "potato"]);
    expect(p.tried.apple.result).toBe("bad");
  });
  it("가져오기 코드의 앞날·없는 날짜·이상한 이름은 받지 않는다", () => {
    const base = { name: "", birth: "2025-01-10", startedAt: null, allergies: ["egg"], tried: {} };
    expect(decodeBabyLink(encodeBabyLink(base), "2025-12-01")?.birth).toBe("2025-01-10");
    expect(decodeBabyLink(encodeBabyLink({ ...base, birth: "2026-01-10" }), "2025-12-01")).toBeNull();
    expect(decodeBabyLink(encodeBabyLink({ ...base, birth: "2025-02-31" }), "2025-12-01")).toBeNull();
    expect(decodeBabyLink(encodeBabyLink({ ...base, allergies: ["egg", "toString", "constructor"] }), "2025-12-01")?.allergies ?? ["egg"]).toEqual(["egg"]);
  });
});
