import { describe, expect, it } from "vitest";
import { findDislikes, formatQty, matchIngredients, planDeductions, roundQty, scaleQty, type Ingredient } from "../src/index";

const ing = (name: string, qty: number | null, unit: Ingredient["unit"]): Ingredient => ({ name, key: name, qty, unit, scalable: true, optional: false, group: "주재료" });

describe("적은 양", () => {
  it("1/3컵을 두 배로 하면 반 컵으로 줄지 않는다", () => {
    expect(scaleQty(1 / 3, "컵", 2, 4)).toBe(0.75);
    expect(scaleQty(0.25, "개", 2, 4)).toBe(0.5);
    expect(scaleQty(1, "큰술", 4, 1)).toBe(0.25);
    expect(scaleQty(3, "개", 2, 3)).toBe(4.5);
  });
  it("양파 1/4개를 쓰면 1/4개가 빠진다", () => {
    const [m] = matchIngredients([ing("양파", 0.25, "개")], [{ id: "a", name: "양파", key: "양파", qty: 2, unit: "개", expiresAt: null } as any]);
    expect(planDeductions(m)[0].use).toBe(0.25);
    expect(roundQty(2 - 0.25, "개")).toBe(1.75);
    expect([formatQty(1.75), formatQty(0.25), formatQty(1.5), formatQty(0.33), formatQty(1.13)]).toEqual(["1.75", "1/4", "1.5", "0.3", "1.1"]);
  });
});

describe("싫어하는 재료는 다른 이름으로 불러도 찾는다", () => {
  it.each([["계란", "달걀"], ["달걀", "계란말이"], ["쇠고기", "소고기 안심"], ["소고기", "다진 쇠고기"], ["대파", "파"], ["새우", "새우살"]])("%s → %s", (word, name) => {
    expect(findDislikes([{ name }], [word]).map((h) => h.word)).toEqual([word]);
  });
  it.each([["파", "양파"], ["무", "무화과"], ["오이", "참외"], ["소고기", "돼지고기"], ["깨", "들깨"]])("%s 는 %s 가 아니다", (word, name) => {
    expect(findDislikes([{ name }], [word])).toEqual([]);
  });
});
