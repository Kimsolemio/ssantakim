import { describe, expect, it } from "vitest";
import {
  BABY_FOODS, BABY_RECIPES, BABY_STAGES, MEASURES, PREP, FamilyProfile, RecipeDraft, amountOf, babyContext, babyMonths, babyRecipeDraft, babyRecipeReady,
  checkBabyFood, checkBabyIngredients, checkBabyRecipe, findBabyFood, monthDay, watchDays, BabyProfile, decodeBabyLink, encodeBabyLink, matchIngredients, mergeBabyLink, type BabyContext,
} from "../src";

const ctx = (months: number, o: Partial<BabyContext> = {}): BabyContext => ({ months, allergies: [], ok: [], bad: [], ...o });
const st = (name: string, months: number, o: Partial<BabyContext> = {}) => checkBabyFood(name, ctx(months, o)).status;
const rec = (title: string) => { const r = BABY_RECIPES.find((x) => x.title === title); if (!r) throw new Error(title); return r; };

describe("자료를 빠짐없이 옮겼는가", () => {
  it("레시피 72개 (초기18·중기18·후기6·완료기6·국10·맛국물10·물4)", () => {
    const n = (k: string) => BABY_RECIPES.filter((r) => r.kind === k).length;
    expect([n("early"), n("mid"), n("late"), n("done"), n("toddler"), n("broth"), n("water")]).toEqual([18, 18, 6, 6, 10, 10, 4]);
    expect(new Set(BABY_RECIPES.map((r) => r.id)).size).toBe(72);
  });
  it("손질표 10가지 × 4단계, 계량 27가지, 월령별 하루 양 8칸", () => {
    expect(PREP).toHaveLength(10);
    for (const p of PREP) expect(Object.keys(p.steps)).toEqual(["early", "mid", "late", "done"]);
    expect(MEASURES).toHaveLength(27);
    expect(BABY_STAGES.flatMap((s) => s.amounts)).toHaveLength(8);
  });
  it("재료 id·이름이 겹치지 않고, 레시피의 모든 재료를 표에서 찾는다", () => {
    expect(new Set(BABY_FOODS.map((f) => f.id)).size).toBe(BABY_FOODS.length);
    const seen = new Map<string, string>();
    for (const f of BABY_FOODS) for (const a of [f.name, ...f.aliases]) { const k = a.replace(/\s|\(.*?\)/g, ""); if (seen.has(k)) expect(`${a}:${seen.get(k)}`).toBe(`${a}:${f.id}`); seen.set(k, f.id); }
    const lost = BABY_RECIPES.flatMap((r) => r.ingredients.filter((i) => !i.strained && !findBabyFood(i.name)).map((i) => `${r.title}/${i.name}`));
    expect(lost).toEqual([]);
  });
});

describe("개월 수", () => {
  it("만 개월", () => {
    expect(babyMonths("2024-03-10", "2024-07-20")).toBe(4);
    expect(babyMonths("2024-03-10", "2024-08-09")).toBe(4);
    expect(babyMonths("2024-03-10", "2024-08-10")).toBe(5);
    expect(babyMonths("2024-08-31", "2025-02-28")).toBe(6); // 말일이 짧은 달
    expect(monthDay("2024-03-10", 6)).toBe("2024-09-10");
    expect(monthDay("2024-08-31", 6)).toBe("2025-02-28");
    expect(amountOf(4)?.meals).toBe("30~50g씩 1회");
    expect(amountOf(16)).toBeNull();
  });
});

describe("이름으로 재료 찾기", () => {
  it.each([
    ["국내산 한우 안심", "beef"], ["다진 소고기", "beef"], ["소고기 양지", "beef_brisket"], ["한우 등심", "beef_fatty"], ["삼겹살 600g", "pork_belly"], ["대구살", "cod"], ["새우살", "shrimp"], ["냉동 새우", "shrimp"],
    ["꿀고구마", "sweet_potato"], ["꿀", "honey"], ["꿀떡", "honey"], ["허니버터칩", "honey"], ["계란", "egg"], ["땅콩버터", "peanut"], ["무가당 플레인 요거트", "plain_yogurt"],
    ["신김치", "kimchi"], ["사과주스", null], ["초코우유", null], ["감자칩", null], ["크림치즈", null], ["만두", null],
  ])("%s → %s", (name, id) => { expect(findBabyFood(name)?.id ?? null).toBe(id); });
});

describe("먹여도 되는가", () => {
  it("월령 전이면 언제부터인지 알려 준다", () => {
    expect(checkBabyFood("감자", ctx(4)).status).toBe("new");
    expect(checkBabyFood("사과", ctx(4))).toMatchObject({ status: "later", label: "5개월부터" });
    expect(st("시금치", 5)).toBe("later");
    expect(st("시금치", 6, { ok: ["spinach"] })).toBe("ok");
  });
  it("꿀은 돌 전 금지, 가공식품은 막고, 모르는 재료는 괜찮다고 하지 않는다", () => {
    expect(st("꿀", 12)).toBe("stop");
    expect(st("사과주스", 8)).toBe("stop");
    expect(st("크림치즈", 10)).toBe("unknown");
    expect(st("햄", 14)).toBe("limit");
    expect(st("소금", 8)).toBe("later");
  });
  it("알레르기·이상 반응은 월령이 지나도 막는다", () => {
    expect(st("계란", 20, { allergies: ["egg"] })).toBe("stop");
    expect(st("마요네즈", 20, { allergies: ["egg"] })).toBe("stop");
    expect(st("사과", 20, { bad: ["apple"] })).toBe("stop");
  });
  it("책 접힌 칸은 늦은 쪽으로 막는다", () => {
    expect(st("호박씨", 15)).toBe("later");
    expect(st("아몬드", 20)).toBe("later");
  });
});

describe("레시피 판정", () => {
  it("가장 늦은 재료에 맞춰 시작 월령을 잡는다", () => {
    const from = (t: string) => checkBabyRecipe(rec(t), ctx(30)).from;
    expect(from("쌀미음")).toBe(4);
    expect(from("사과미음")).toBe(5);
    expect(from("배당근미음")).toBe(6);
    expect(from("콩나물연두부죽")).toBe(9);
    expect(from("감자강낭콩죽")).toBe(7); // 깨소금은 빼도 되는 재료
    expect(from("고구마호두진밥")).toBe(10);
    expect(from("쇠고기 국물")).toBe(6); // 양지는 우리고 건진다
  });
  it("선택 재료는 빼고 만들라고 한다", () => {
    const c = checkBabyRecipe(rec("쇠고기표고버섯죽"), ctx(8));
    expect(c.blockers).toEqual([]);
    expect(c.skip.map((s) => s.name)).toEqual(["참기름"]);
    expect(babyRecipeReady(c, 8)).toBe(true);
  });
  it("4개월에 되는 것은 초기 5가지 중 네 가지와 감자오이", () => {
    const ok = BABY_RECIPES.filter((r) => babyRecipeReady(checkBabyRecipe(r, ctx(4)), 4)).map((r) => r.title);
    expect(ok).toEqual(["쌀미음", "고구마미음", "감자미음", "단호박미음", "감자오이미음"]);
  });
  it("돌 전에 되는 레시피에는 소금·설탕·꿀·간장이 없다", () => {
    for (const r of BABY_RECIPES) {
      const c = checkBabyRecipe(r, ctx(12));
      if (!babyRecipeReady(c, 12)) continue;
      const skip = new Set(c.skip.map((s) => s.name));
      for (const i of r.ingredients) if (!skip.has(i.name)) expect(`${r.title}:${i.name}`).not.toMatch(/:소금$|설탕|꿀|간장|케첩|마요/);
    }
  });
  it("우려 건지는 재료도 알레르기는 본다", () => {
    expect(checkBabyRecipe(rec("해물 국물"), ctx(20, { allergies: ["crustacean"] })).blockers.map((b) => b.name)).toEqual(["새우"]);
  });
  it("AI가 만든 재료 목록도 같은 규칙으로 본다", () => {
    const c = checkBabyIngredients([{ name: "쌀" }, { name: "꿀" }, { name: "애호박" }, { name: "들어 본 적 없는 것" }], ctx(8));
    expect(c.blockers.map((b) => b.name)).toEqual(["꿀"]);
    expect(c.unknown).toEqual(["들어 본 적 없는 것"]);
  });
});

describe("저장·연결", () => {
  it("내 레시피 모양으로 바꾸고 냉장고와 맞춰 본다", () => {
    for (const r of BABY_RECIPES) expect(RecipeDraft.safeParse(babyRecipeDraft(r)).success, r.title).toBe(true);
    const fridge = [{ name: "감자", key: "potato", qty: 3, unit: "개" as const, expiresAt: null }, { name: "쌀", key: "rice", qty: 2, unit: "kg" as const, expiresAt: null }];
    expect(matchIngredients(rec("감자미음").ingredients, fridge).map((m) => m.status)).toEqual(["enough", "unknown_amount", "always"]);
  });
  it("아기 정보가 깨져 있어도 가족 설정은 열린다", () => {
    expect(FamilyProfile.parse({ baby: { birth: "x" } }).baby).toBeNull();
    expect(FamilyProfile.parse({}).baby).toBeUndefined();
  });
  it("AI로 보내는 맥락에는 이름·생일이 없다", () => {
    const p = BabyProfile.parse({ name: "아기", birth: "2024-08-10", tried: { potato: { name: "감자", firstAt: "2025-01-01", result: "ok" }, apple: { name: "사과", firstAt: "2025-01-10", result: "bad" } } });
    const c = babyContext(p, "2025-02-20");
    expect(c).toEqual({ months: 6, allergies: [], ok: ["potato"], bad: ["apple"] });
  });
  it("아이하루와 맞추는 코드: 이름은 빠지고, 합칠 때는 안전한 쪽으로", () => {
    const a = BabyProfile.parse({ name: "비밀", birth: "2024-08-10", startedAt: "2025-01-10", allergies: ["egg"], tried: { potato: { name: "감자", firstAt: "2025-01-12", result: "ok" }, apple: { name: "사과", firstAt: "2025-01-20", result: "bad" } } });
    const code = encodeBabyLink(a);
    expect(code).toMatch(/^EUS1\.[A-Za-z0-9_-]+$/);
    const back = decodeBabyLink(`아이하루에서 보냈어요 ${code} 끝`)!;
    expect(back).toEqual({ birth: a.birth, startedAt: a.startedAt, allergies: a.allergies, tried: a.tried });
    const b = BabyProfile.parse({ name: "우리", birth: "2024-08-10", startedAt: "2025-01-15", allergies: ["milk"], tried: { apple: { name: "사과", firstAt: "2025-01-25", result: "ok" }, potato: { name: "감자", firstAt: "2025-01-11", result: "watching" } } });
    const m = mergeBabyLink(b, back, "2025-02-01");
    // 여기서 처음 알게 된 이상 반응은 오늘 것으로 보고 새 재료를 쉰다. 다시 가져와도 날짜는 그대로다
    expect(m.tried.apple.badAt).toBe("2025-02-01");
    expect(mergeBabyLink(m, back, "2025-03-01").tried.apple.badAt).toBe("2025-02-01");
    expect(m).toMatchObject({ name: "우리", startedAt: "2025-01-10", allergies: ["milk", "egg"] });
    expect(m.tried.apple).toMatchObject({ result: "bad", firstAt: "2025-01-20" });
    expect(m.tried.potato).toMatchObject({ result: "ok", firstAt: "2025-01-11" });
    for (const bad of ["", "안녕", "EUS1.zzzzzzzzzzzzzzzzzzzzzzzz", code.slice(0, 40)]) expect(decodeBabyLink(bad)).toBeNull();
  });
  it("새 재료 관찰 일수", () => {
    expect(watchDays(findBabyFood("감자"), "2025-01-01", "2025-01-10")).toBe(7);
    expect(watchDays(findBabyFood("감자"), "2025-01-01", "2025-03-01")).toBe(3);
    expect(watchDays(findBabyFood("바지락"), "2025-01-01", "2026-03-01")).toBe(5);
    // 6개월이 지나 시작하면 첫 달이어도 3일 (고기가 늦어지지 않게)
    expect(watchDays(findBabyFood("감자"), "2025-07-05", "2025-07-10", "2025-01-01")).toBe(3);
    expect(watchDays(findBabyFood("감자"), "2025-05-05", "2025-05-10", "2025-01-01")).toBe(7);
  });
});
