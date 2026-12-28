import { describe, expect, it } from "vitest";
import { ALLERGENS, BABY_FOODS, BABY_RECIPES, BabyProfile, babyPausedBy, MealPlanEntry, addDays, babyContext, findBabyFood, forStage, markTried, babyPlanFrom, babyRecipeById, babyShoppingRecipe, babyToConfirm, babyIronGap, babyWeekMonotone, monthDay, draftBabyWeek, draftWeek, needsAsRecipe, planShopping, combinePlanIngredients, plannable, pickableCount, fridgeLeftFor, provisionalKey, reviewBabyWeek, weekDays, type Ingredient, type Recipe } from "../src";

const T = "2026-12-28"; // 월요일
const ing = (name: string, qty: number | null, unit: Ingredient["unit"], o: Partial<Ingredient> = {}): Ingredient => ({ name, key: provisionalKey(name), qty, unit, scalable: true, optional: false, group: "주재료", ...o });
const rec = (id: string, ingredients: Ingredient[], o: Partial<Recipe> = {}) => ({ id, title: id, ingredients, servingsBase: 2, cookedLog: [], tags: [], favorite: false, ...o } as unknown as Recipe & { id: string });
const fr = (name: string, qty: number | null, unit: Ingredient["unit"], days: number | null) => ({ name, key: provisionalKey(name), qty, unit, expiresAt: days == null ? null : addDays(T, days) });
const dinners = (n: number) => weekDays(T).slice(0, n).map((date) => ({ date, slot: "저녁" as const }));
const O = { servings: 2, today: T };

describe("한 주 식단 짜기", () => {
  it("기한이 먼저 오는 재료를 먼저 쓴다", () => {
    const R = [rec("감자조림", [ing("감자", 2, "개")]), rec("고등어구이", [ing("고등어", 1, "마리")]), rec("두부조림", [ing("두부", 1, "모")])];
    const w = draftWeek(dinners(3), R, [fr("감자", 5, "개", 30), fr("두부", 1, "모", 3), fr("고등어", 2, "마리", 1)], O);
    expect(w.map((x) => x.recipe?.id)).toEqual(["고등어구이", "두부조림", "감자조림"]);
    expect(w[0]).toMatchObject({ missing: [], expiring: [{ name: "고등어", expiresAt: "2026-12-29" }] });
  });
  it("그날 이미 기한이 지난 것은 없는 것으로, 앞에서 다 쓴 것은 모자란 것으로 본다", () => {
    const R = [rec("두부찌개", [ing("두부", 1, "모")]), rec("두부부침", [ing("두부", 1, "모")])];
    expect(draftWeek(dinners(2), R, [fr("두부", 1, "모", 10)], O).map((x) => x.missing)).toEqual([[], ["두부"]]);
    const late = draftWeek([{ date: addDays(T, 4), slot: "저녁" }], [R[0]], [fr("두부", 1, "모", 2)], O);
    expect(late[0].missing).toEqual(["두부"]);
  });
  it("같은 요리는 한 번만, 레시피가 모자라면 빈 칸으로 남긴다", () => {
    const w = draftWeek(dinners(4), [rec("가", [ing("감자", 1, "개")]), rec("나", [ing("오이", 1, "개")])], [], O);
    expect(w.filter((x) => x.recipe).length).toBe(2);
    expect(new Set(w.filter((x) => x.recipe).map((x) => x.recipe!.id)).size).toBe(2);
    expect(w.filter((x) => !x.recipe).length).toBe(2);
  });
  it("이미 정한 식단의 요리는 또 고르지 않고, 그 재료를 먼저 쓴 셈 친다", () => {
    const a = rec("두부찌개", [ing("두부", 1, "모")]), b = rec("두부부침", [ing("두부", 1, "모")]);
    const w = draftWeek([{ date: addDays(T, 1), slot: "저녁" }], [a, b], [fr("두부", 1, "모", 10)], { ...O, planned: [{ date: T, slot: "저녁", recipe: a, servings: 2 }] });
    expect(w[0]).toMatchObject({ recipe: { id: "두부부침" }, missing: ["두부"] });
  });
  it("이유식과 싫어하는 재료가 든 레시피는 넣지 않는다", () => {
    const R = [rec("소고기미음", [ing("소고기", 10, "g")], { tags: ["이유식"] }), rec("오이무침", [ing("오이", 1, "개")]), rec("감자국", [ing("감자", 1, "개")])];
    expect(draftWeek(dinners(3), R, [], { ...O, dislikes: ["오이"] }).map((x) => x.recipe?.id)).toEqual(["감자국", undefined, undefined]);
    expect(plannable(R[0])).toBe(false);
  });
  it("싫어하는 재료는 빼도 되는(선택) 재료로 들어 있어도 넣지 않는다", () => {
    const r = rec("시금치무침", [ing("시금치", 1, "단"), ing("땅콩", 10, "g", { optional: true })]);
    expect(plannable(r)).toBe(true);
    expect(plannable(r, ["땅콩"])).toBe(false);
  });
  it("이름이 같은 레시피는 하나로 센다 (모자란 날 수를 셈할 때)", () => {
    const R = [rec("a", [ing("두부", 1, "모")], { title: "된장찌개" }), rec("b", [ing("감자", 1, "개")], { title: "된장 찌개" }), rec("c", [ing("오이", 1, "개")])];
    expect(draftWeek(dinners(3), R, [], O).filter((x) => x.recipe).length).toBe(2);
    expect(pickableCount(R, {})).toBe(2);
    expect(pickableCount(R, { planned: [{ date: T, slot: "저녁", recipe: R[0], servings: 2 }] })).toBe(1);
    expect(pickableCount(R, { dislikes: ["오이"] })).toBe(1);
  });
  it("뒷날에 정해 둔 요리와 이름이 같은 것은 바꿀 때도 고르지 않는다", () => {
    const R = [rec("a", [ing("두부", 1, "모")], { title: "된장찌개" }), rec("b", [ing("두부", 1, "모")], { title: "된장찌개" }), rec("c", [ing("오이", 1, "개")])];
    const w = draftWeek(dinners(2), R, [fr("두부", 5, "모", 9)], { ...O, fixed: { [`${addDays(T, 1)}|저녁`]: "a" } });
    expect(w.map((x) => x.recipe?.id)).toEqual(["c", "a"]);
  });
  it("모자란 날의 새 메뉴를 물을 때: 앞에서 쓴 것과 그날 전에 기한이 지나는 것은 뺀다", () => {
    const left = fridgeLeftFor(addDays(T, 3), [{ recipe: rec("두부찌개", [ing("두부", 1, "모")]), servings: 2 }], [fr("두부", 1, "모", 10), fr("감자", 5, "개", 30), fr("고등어", 1, "마리", 2), fr("오이", 1, "개", 3)], O);
    expect(left.map((f) => f.name)).toEqual(["감자", "오이"]);
  });
  it("다른 걸로를 누르면 그 칸만 바뀐다", () => {
    const R = ["가", "나", "다", "라"].map((x, i) => rec(x, [ing(["감자", "오이", "두부", "당근"][i], 1, "개")]));
    const one = draftWeek(dinners(2), R, [], O);
    const fixed = { [`${one[1].date}|저녁`]: one[1].recipe!.id };
    const two = draftWeek(dinners(2), R, [], { ...O, fixed, rejected: { [`${T}|저녁`]: [one[0].recipe!.id] } });
    expect(two[0].recipe!.id).not.toBe(one[0].recipe!.id);
    expect(two[1].recipe!.id).toBe(one[1].recipe!.id);
  });
  it("레시피 없는 새 메뉴의 살 것도 냉장고와 맞춰 장보기에 넣는다", () => {
    const rows = planShopping(combinePlanIngredients([{ recipe: needsAsRecipe("감자 닭조림", ["닭고기", "당근"]), servings: 2 }]), [{ ...fr("당근", 2, "개", 5) }]);
    expect(rows.map((r) => r.need.ingredient.name)).toEqual(["닭고기"]);
  });
  it("예전 식단 줄은 그대로 읽힌다", () => {
    expect(MealPlanEntry.parse({ date: T, slot: "저녁", recipeId: "a", title: "가", servings: 2 }).kind).toBeUndefined();
    expect("kind" in MealPlanEntry.parse({ date: T, slot: "저녁", recipeId: "a" })).toBe(false);
  });
});

const baby = (o: Partial<BabyProfile> = {}) => BabyProfile.parse({ birth: addDays(T, -190), startedAt: T, allergies: [], tried: {}, stage: "early", ...o });
const ok = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { name: id, firstAt: addDays(T, -40), result: "ok" }]));
const weeks = (n: number) => Array.from({ length: n * 7 }, (_, i) => addDays(T, i));

describe("한 주 이유식 짜기", () => {
  it("시작을 누르기 전, 만 4개월 전에는 아무것도 짜지 않는다", () => {
    expect(draftBabyWeek(baby({ startedAt: null }), weeks(1), { today: T })).toEqual([]);
    expect(babyPlanFrom(baby({ birth: addDays(T, -100) }), T)).toBeNull();
    expect(draftBabyWeek(baby({ birth: addDays(T, -100) }), weeks(1), { today: T })).toEqual([]);
  });
  it("6개월 전에 시작하면 첫 주는 쌀미음만", () => {
    const w = draftBabyWeek(baby({ birth: addDays(T, -140) }), weeks(1), { today: T });
    expect(w.map((d) => d.recipe.id)).toEqual(Array(7).fill("rice-gruel"));
    expect(w[0].fresh?.id).toBe("rice");
    expect(w[6].watch).toMatchObject({ id: "rice", day: 7, of: 7 });
  });
  it.each([["4개월", 125], ["5개월", 160], ["6개월", 190], ["7개월", 220], ["8개월", 250], ["11개월", 345], ["13개월", 400]])("%s: 새 재료는 늘 한 가지, 지켜보는 동안 다른 새 재료 없음, 안 되는 재료 없음", (_n, age) => {
    for (const stage of ["early", "mid", "late", "done"] as const) {
      for (const startedAt of [T, addDays(T, -60)]) {
        const p = baby({ birth: addDays(T, -age), stage, startedAt, tried: startedAt === T ? {} : ok("rice", "potato", "zucchini") });
        const w = draftBabyWeek(p, weeks(8), { today: T });
        const seen = new Set(Object.keys(p.tried));
        let until = "", least = "";
        for (const d of w) {
          if (d.fresh) {
            // 지켜보는 날이 끝난 뒤에만. 그사이 6개월이 되면 사흘만 채우면 된다
            expect(d.date >= until || (d.date >= monthDay(p.birth, 6) && d.date >= least), `${d.date} ${d.fresh.name}`).toBe(true);
            expect(seen.has(d.fresh.id)).toBe(false);
            seen.add(d.fresh.id);
            expect(d.watch!.of).toBeGreaterThanOrEqual(3);
            until = addDays(d.date, d.watch!.of); least = addDays(d.date, 3);
          }
          expect(d.recipe.ingredients.some((i) => /꿀|소금|설탕|간장|된장/.test(i.name) && !i.optional)).toBe(false);
        }
        // 저장한 뒤 다시 봐도 모두 통과한다
        expect([...reviewBabyWeek(p, w.map((d) => ({ date: d.date, babyId: d.recipe.id })), T).values()].filter((x) => x.stop)).toEqual([]);
      }
    }
  });
  const animal = (d: { recipe: { ingredients: { name: string; strained?: boolean; optional?: boolean }[] } }) => d.recipe.ingredients.some((i) => !i.strained && !i.optional && /쇠고기|소고기|닭 가슴살|노른자|달걀|대구|조기|황태|생선|도미|가자미|연어/.test(i.name));
  it("6개월에 처음 시작하면 넷째 날부터 고기가 나오고, 그 뒤로 날마다 고기·생선·달걀이 든다", () => {
    const w = draftBabyWeek(baby({ birth: addDays(T, -190), startedAt: T }), weeks(8), { today: T });
    expect(w.length).toBe(56);
    expect(w.slice(0, 3).every((d) => d.recipe.id === "rice-gruel")).toBe(true);
    expect(w[3].fresh?.id).toBe("beef");
    expect(w.slice(3).filter((d) => !animal(d)).map((d) => d.recipe.title)).toEqual([]);
    // 고기를 지켜보는 사흘에는 다른 새 재료가 없다
    expect(w.slice(4, 6).every((d) => !d.fresh)).toBe(true);
    expect(w[6].fresh).not.toBeNull();
  });
  it("6개월 전에 시작했으면 6개월이 되고 사흘 안에 고기가 나온다", () => {
    for (const age of [130, 150, 160, 168, 175, 180]) {
      const p = baby({ birth: addDays(T, -age), startedAt: T });
      const six = monthDay(p.birth, 6);
      const w = draftBabyWeek(p, weeks(12), { today: T });
      const first = w.find((d) => d.fresh?.id === "beef")!;
      const late = Math.round((Date.parse(first.date) - Math.max(Date.parse(six), Date.parse(T))) / 86_400_000);
      expect(first.date >= six, `${age}일`).toBe(true);
      expect(late, `${age}일`).toBeLessThanOrEqual(3);
      expect(w.filter((d) => d.date >= first.date && !animal(d)).map((d) => d.recipe.title), `${age}일`).toEqual([]);
      expect(w.filter((d) => d.date < six).some((d) => /고기/.test(d.recipe.title))).toBe(false);
    }
  });
  it("중기·후기·완료기에도 고기를 먹기 시작한 뒤에는 날마다 든다. 바꿔도 그렇다", () => {
    for (const [birth, stage] of [[-230, "mid"], [-320, "late"], [-420, "done"]] as const) {
      const p = baby({ birth: addDays(T, birth), stage, startedAt: addDays(T, -60), tried: ok("rice", "zucchini", "beef", "carrot") });
      const w = draftBabyWeek(p, weeks(5), { today: T });
      expect(w.length).toBe(35);
      expect(w.filter((d) => !animal(d)).map((d) => d.recipe.title), stage).toEqual([]);
      const two = draftBabyWeek(p, weeks(1), { today: T, rejected: Object.fromEntries(w.slice(0, 7).map((d) => [d.date, [d.recipe.id]])) });
      expect(two.every(animal), stage).toBe(true);
      expect([...reviewBabyWeek(p, w.map((d) => ({ date: d.date, babyId: d.recipe.id })), T).values()].filter((x) => x.stop)).toEqual([]);
    }
  });
  it("고기를 곁들인 메뉴는 재료와 만드는 법에 고기가 있고, 장보기에도 담긴다", () => {
    const r = babyRecipeById("potato-gruel+beef")!;
    expect(r.title).toBe("쇠고기 감자미음");
    expect(r.steps.at(-1)).toContain("속까지 익도록");
    expect(babyShoppingRecipe(r).ingredients.map((i) => [i.name, i.qty])).toEqual([["감자", 10], ["간 쇠고기", 10]]);
    expect(babyRecipeById("potato-gruel+honey")).toBeUndefined();
  });
  it("6개월부터 고기·생선·달걀이 없는 날이 있으면 알린다. 고기에 반응이 있었으면 진료에서 정하게 한다", () => {
    const young = baby({ birth: addDays(T, -140), startedAt: addDays(T, -10), tried: ok("rice") });
    const no = [{ date: T, babyId: "potato-gruel" }];
    expect(babyIronGap(young, no, T)).toBeNull();
    const p = baby({ birth: addDays(T, -200), startedAt: addDays(T, -10), tried: ok("rice") });
    expect(babyIronGap(p, no, T)).toBe("missing");
    expect(babyIronGap(p, [{ date: T, babyId: "potato-gruel+beef" }], T)).toBeNull();
    expect(babyIronGap({ ...p, tried: {} }, no, T)).toBeNull();
    expect(babyIronGap({ ...p, tried: { ...p.tried, beef: { name: "쇠고기", firstAt: T, result: "bad" } } }, no, T)).toBe("ask");
  });
  it("후기·완료기: 먹여 본 것이 넉넉하면 미음으로 돌아가지 않고, 적으면 비우지 않고 한 가지씩 늘려 간다", () => {
    for (const [birth, stage] of [[-320, "late"], [-420, "done"]] as const) {
      const at = { birth: addDays(T, birth), stage, startedAt: addDays(T, -60) };
      const many = baby({ ...at, tried: ok("rice", "zucchini", "beef", "carrot", "onion", "potato", "sweet_potato", "egg_yolk", "broccoli", "cabbage", "apple", "pear", "cod", "kelp", "shiitake") });
      const m = draftBabyWeek(many, weeks(2), { today: T });
      expect(m.length).toBe(14);
      expect(m.filter((d) => d.recipe.kind === "early").map((d) => d.recipe.title), stage).toEqual([]);
      expect(babyWeekMonotone(many, m)).toBe(false);
      for (const tried of [{}, ok("rice"), ok("rice", "zucchini"), ok("rice", "zucchini", "beef")]) {
        const few = baby({ ...at, tried });
        const w = draftBabyWeek(few, weeks(2), { today: T });
        expect(w.map((d) => d.date), `${stage} ${Object.keys(tried)}`).toEqual(weeks(2));
        expect(babyWeekMonotone(few, w)).toBe(true);
        // 새 재료는 지켜보는 날 내내 먹인다 (한 번만 주고 괜찮았다고 넘어가지 않게)
        for (const [i, d] of w.entries()) if (d.fresh) for (const x of w.slice(i, i + d.watch!.of)) expect(x.recipe.ingredients.some((g) => findBabyFood(g.name)?.id === d.fresh!.id), `${x.date} ${x.recipe.title}`).toBe(true);
        if ("beef" in tried) expect(w.every(animal)).toBe(true);
      }
    }
  });
  it.each(Object.keys(ALLERGENS))("%s 알레르기: 빼도 되는 재료로도 나오지 않는다. 이른 재료도 그렇다", (a) => {
    const known = ok(...BABY_FOODS.map((f) => f.id));
    for (const [age, stage] of [[190, "early"], [244, "mid"], [330, "late"], [420, "done"]] as const) {
      const p = baby({ birth: addDays(T, -age), stage, startedAt: addDays(T, -60), allergies: [a], tried: known });
      const w = draftBabyWeek(p, weeks(3), { today: T });
      expect(w.length, `${a} ${stage}`).toBeGreaterThan(0);
      for (const d of w) for (const i of d.recipe.ingredients) {
        const f = findBabyFood(i.name)!;
        expect(f.allergens.includes(a as never), `${a}: ${d.recipe.title} ${i.name}`).toBe(false);
        if (!i.strained) expect(f.from <= babyContext(p, d.date).months, `${d.date} ${d.recipe.title} ${i.name}`).toBe(true);
      }
    }
  });
  it("짠 뒤에 적은 알레르기·이상 반응이 빼도 되는 재료여도 이유가 뜬다", () => {
    const p = baby({ birth: addDays(T, -420), stage: "done", startedAt: addDays(T, -300), tried: ok(...BABY_FOODS.map((f) => f.id)) });
    const e = [{ date: T, babyId: "sweet-potato-walnut-rice+beef" }];
    expect(reviewBabyWeek(p, e, T).get(T)!.stop).toBeNull();
    expect(reviewBabyWeek({ ...p, allergies: ["treenut"] }, e, T).get(T)!.stop).toContain("호두");
    expect(reviewBabyWeek({ ...p, tried: { ...p.tried, walnut: markTried(p.tried.walnut, "bad", T) } }, e, T).get(T)!.stop).toContain("호두");
  });
  it("이상 반응을 적으면 닷새 동안 새 재료를 쉬고, 가까운 재료는 먼저 권하지 않는다", () => {
    const at = { birth: addDays(T, -250), stage: "mid" as const, startedAt: addDays(T, -60) };
    const bad = (id: string, name: string, badAt?: string) => ({ [id]: { name, firstAt: addDays(T, -30), result: "bad" as const, ...(badAt ? { badAt } : {}) } });
    const w = draftBabyWeek(baby({ ...at, tried: { ...ok("rice", "beef", "zucchini", "carrot"), ...bad("potato", "감자", T) } }), weeks(2), { today: T });
    expect(w.filter((d) => d.fresh).every((d) => d.date >= addDays(T, 5))).toBe(true);
    expect(w.some((d) => d.fresh)).toBe(true);
    const news = (tried: BabyProfile["tried"], stage: "early" | "mid" = "mid") => draftBabyWeek(baby({ ...at, stage, tried }), weeks(16), { today: T }).flatMap((d) => (d.fresh ? [BABY_FOODS.find((f) => f.id === d.fresh!.id)!] : []));
    const base = ok("rice", "carrot", "shiitake", "apple", "pear", "onion", "zucchini");
    expect(news({ ...base, ...ok("beef"), ...bad("cod", "대구") }).some((f) => f.group === "생선류" || f.allergens.includes("fish"))).toBe(false);
    expect(news({ ...base, ...ok("beef"), ...bad("tofu", "두부") }).some((f) => f.allergens.includes("soy") || f.group === "콩·견과류")).toBe(false);
    // 쇠고기에 반응이 있었으면 닭고기를 앱이 먼저 시작하지 않는다. 이미 잘 먹던 닭고기는 그대로 쓴다
    expect(news({ ...ok("rice"), ...bad("beef", "쇠고기") }, "early").some((f) => f.group === "육류")).toBe(false);
    const p = baby({ ...at, tried: { ...base, ...bad("beef", "쇠고기", T) } });
    expect(babyIronGap(p, draftBabyWeek(p, weeks(1), { today: T }).map((d) => ({ date: d.date, babyId: d.recipe.id })), T)).toBe("ask");
    const chicken = draftBabyWeek(baby({ ...at, tried: { ...base, ...ok("chicken_breast"), ...bad("beef", "쇠고기") } }), weeks(1), { today: T });
    expect(chicken.length).toBe(7);
    expect(chicken.every(animal)).toBe(true);
    // 저장해 둔 식단도 다시 볼 때 막는다
    expect(reviewBabyWeek(p, [{ date: T, babyId: "chicken-gruel" }], T).get(T)!.stop).toContain("반응");
  });
  it("결과를 바꾸면 반응이 있던 날을 함께 적고, 괜찮았다고 고치면 지운다", () => {
    const t = { name: "감자", firstAt: addDays(T, -2), result: "watching" as const };
    const bad = markTried(t, "bad", T);
    expect(bad).toEqual({ ...t, result: "bad", badAt: T });
    expect(markTried(bad, "ok", T)).toEqual({ ...t, result: "ok" });
    expect(baby({ tried: { potato: bad } }).tried.potato.badAt).toBe(T);
    expect("badAt" in baby({ tried: { potato: t } }).tried.potato).toBe(false);
  });
  it("같은 날 두 줄이 있으면 안 되는 쪽의 이유가 남는다", () => {
    const p = baby({ birth: addDays(T, -250), stage: "mid", startedAt: addDays(T, -60), allergies: ["milk"], tried: ok("rice", "sweet_potato", "carrot") });
    for (const ids of [["sweet-potato-carrot", "rice-gruel"], ["rice-gruel", "sweet-potato-carrot"]]) expect(reviewBabyWeek(p, ids.map((babyId) => ({ date: T, babyId })), T).get(T)!.stop).toContain("분유");
  });
  it("여러 가지를 지켜보는 중이면 가장 늦게 끝나는 것까지 기다리고, 날이 지난 것은 모두 물어본다", () => {
    const at = { birth: addDays(T, -420), stage: "mid" as const, startedAt: addDays(T, -200) };
    const w = (name: string, days: number) => ({ name, firstAt: addDays(T, -days), result: "watching" as const });
    const clam = BABY_FOODS.find((f) => f.group === "조개류" && f.from <= 13)!;
    const plan = draftBabyWeek(baby({ ...at, tried: { ...ok("rice", "beef"), [clam.id]: w(clam.name, 1), zucchini: w("애호박", 0) } }), weeks(2), { today: T });
    expect(plan.find((d) => d.fresh)!.date >= addDays(T, 4)).toBe(true);
    expect(babyToConfirm(baby({ ...at, tried: { ...ok("rice"), potato: w("감자", 10), zucchini: w("애호박", 1) } }), T)).toBe("감자");
  });
  it("지켜보는 사이 만 6개월이 되어도, 남은 다른 재료를 다 지켜본 뒤에 새 재료를 시작한다", () => {
    // 어제 만 6개월. 이틀 전에 감자(첫 달 이레 → 짧아져 사흘), 오늘 애호박(사흘)
    const p = baby({ birth: "2026-06-27", stage: "early", startedAt: "2026-12-10", tried: { ...ok("rice"), potato: { name: "감자", firstAt: "2026-12-26", result: "watching" }, zucchini: { name: "애호박", firstAt: "2026-12-28", result: "watching" } } });
    const plan = draftBabyWeek(p, Array.from({ length: 7 }, (_, i) => addDays("2026-12-28", i)), { today: "2026-12-28" });
    expect(plan.find((d) => d.fresh)!.date).toBe("2026-12-31");
  });
  it("같은 날 안전한 두 줄이면 처음 먹이는 재료 쪽을 알린다. 차례가 바뀌어도 그렇다", () => {
    const p = baby({ birth: addDays(T, -200), stage: "early", startedAt: addDays(T, -20), tried: ok("rice") });
    const two = ["potato-gruel", "rice-gruel"].map((babyId) => ({ date: T, babyId }));
    for (const e of [two, [...two].reverse()]) expect(reviewBabyWeek(p, e, T).get(T)).toMatchObject({ stop: null, fresh: { id: "potato" } });
  });
  it("이상 반응 뒤 쉬는 중이면 그 재료를 알려 준다", () => {
    const p = baby({ birth: addDays(T, -200), stage: "early", startedAt: addDays(T, -20), tried: { potato: { name: "감자", firstAt: addDays(T, -9), result: "bad", badAt: addDays(T, -1) } } });
    expect(draftBabyWeek(p, weeks(1).slice(0, 3), { today: T })).toEqual([]);
    expect(babyPausedBy(p, T)).toBe("감자");
    expect(babyPausedBy(p, addDays(T, 4))).toBeNull();
  });
  it("고기를 곁들인 말이 메뉴와 단계에 맞는다", () => {
    const end = (id: string) => babyRecipeById(id)!.steps.slice(-2).join(" ");
    expect(end("potato-gruel+beef")).toMatch(/곱게 으깨요.*다 된 미음에 으깬 쇠고기를/);
    expect(end("potato-carrot-rice+beef")).toMatch(/3mm로 다져요.*다 된 밥에 쇠고기를 섞고, 고기가 속까지 익도록/);
    expect(end("old-pumpkin-carrot+chicken_breast")).toMatch(/3mm로 다져요.*다 된 죽에 닭고기를/);
    expect(end("black-sesame-tatsoi-rice+beef")).toMatch(/5mm로 썰어요/);
    const r = babyRecipeById("potato-gruel")!;
    expect(forStage(r, "early")).toBe(r);
    expect(forStage(r, "late").tip).toContain("체에 거르지 말고");
    for (const x of BABY_RECIPES.filter((x) => x.kind === "early")) expect(forStage(x, "late").steps.join(" "), x.title).not.toMatch(/고운체|쌀[^.]*곱게 갈/);
    expect(forStage(babyRecipeById("rice-gruel")!, "done").tip).not.toContain("주르륵");
  });
  it("알레르기와 이상 반응이 있던 재료는 나오지 않는다", () => {
    const p = baby({ birth: addDays(T, -250), stage: "mid", startedAt: addDays(T, -90), allergies: ["soy", "fish"], tried: { ...ok("rice"), beef: { name: "쇠고기", firstAt: addDays(T, -20), result: "bad" } } });
    const all = draftBabyWeek(p, weeks(12), { today: T });
    expect(all.length).toBeGreaterThan(40);
    for (const d of all) expect(d.recipe.ingredients.some((i) => /쇠고기|두부|콩|대구|조기|생선|도미/.test(i.name) && !/완두|강낭/.test(i.name)), d.recipe.title).toBe(false);
  });
  it("다른 걸로를 눌러도 규칙은 그대로다", () => {
    const p = baby({ birth: addDays(T, -160), startedAt: addDays(T, -10), tried: { rice: { name: "쌀", firstAt: addDays(T, -10), result: "ok" } } });
    const one = draftBabyWeek(p, weeks(1), { today: T });
    const two = draftBabyWeek(p, weeks(1), { today: T, rejected: { [T]: [one[0].recipe.id] } });
    expect(two[0].recipe.id).not.toBe(one[0].recipe.id);
    expect(two.filter((d) => d.fresh).length).toBe(1);
  });
  it("지켜볼 날이 지났는데 괜찮았는지 안 적었으면 오늘은 새 재료를 시작하지 않는다", () => {
    const p = baby({ birth: addDays(T, -160), startedAt: addDays(T, -9), tried: { rice: { name: "쌀", firstAt: addDays(T, -9), result: "watching" } } });
    expect(babyToConfirm(p, T)).toBe("쌀");
    const w = draftBabyWeek(p, weeks(1), { today: T });
    expect(w[0]).toMatchObject({ recipe: { id: "rice-gruel" }, fresh: null });
    expect(w[1].fresh).not.toBeNull();
  });
  it("짠 뒤에 이상 반응을 적으면 저장한 식단에 이유가 뜬다", () => {
    const p = baby({ birth: addDays(T, -160), startedAt: addDays(T, -60), tried: ok("rice", "potato") });
    const plan = [{ date: addDays(T, 1), babyId: "potato-gruel" }];
    expect(reviewBabyWeek(p, plan, T).get(plan[0].date)!.stop).toBeNull();
    const bad = { ...p, tried: { ...p.tried, potato: { ...p.tried.potato, result: "bad" as const } } };
    expect(reviewBabyWeek(bad, plan, T).get(plan[0].date)!.stop).toContain("반응 있었음");
    expect(reviewBabyWeek({ ...p, startedAt: null }, plan, T).get(plan[0].date)!.stop).toContain("시작");
  });
  it("새 재료 두 가지를 겹쳐 넣으면 막는다", () => {
    const p = baby({ birth: addDays(T, -160), startedAt: addDays(T, -60), tried: ok("rice") });
    const r = reviewBabyWeek(p, [{ date: T, babyId: "potato-gruel" }, { date: addDays(T, 1), babyId: "sweet-potato-gruel" }, { date: addDays(T, 3), babyId: "sweet-potato-gruel" }, { date: addDays(T, 6), babyId: "potato-cucumber-gruel" }], T);
    expect([...r.values()].map((x) => !x.stop)).toEqual([true, false, true, true]);
  });
  it("장보기에는 쌀과 물을 넣지 않는다", () => {
    expect(babyShoppingRecipe(babyRecipeById("potato-gruel")!).ingredients.map((i) => i.name)).toEqual(["감자"]);
  });
});
