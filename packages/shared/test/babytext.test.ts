import { describe, expect, it } from "vitest";
import { BABY_RECIPES, blockUnknown, checkBabyFood, reviewBabyRecipe, scanBabyText, type BabyContext } from "../src/index";

const ctx = (o: Partial<BabyContext> = {}): BabyContext => ({ months: 8, stage: "middle", allergies: [], ok: [], bad: [], ...o }) as unknown as BabyContext;
const words = (t: string, o?: Partial<BabyContext>) => scanBabyText(t, ctx(o)).map((h) => h.word);

describe("넣으라는 말은 잡는다", () => {
  it.each([
    "올리고당 1큰술을 넣어요.", "조청을 한 숟가락 넣어 윤기를 내요.", "매실청 1작은술로 단맛을 내요.", "액젓을 몇 방울 넣어 감칠맛을 내요.",
    "다시다를 조금 넣어요.", "치킨스톡을 풀어요.", "마지막에 간을 맞춰요.", "소금은 빼지 말고 꼭 넣어요", "꿀을 안 넣으면 맛이 없어요",
    "꿀 빼지 마세요", "꿀은 생략하지 마세요", "꿀이 빠지면 섭섭해요", "꿀을 넣지 않아도 되지만 넣으면 좋아요", "소금을 빼면 싱거우니 한 꼬집 넣어요",
    "간장 없이는 맛이 안 나요, 조금 넣어요", "우유 정도 넣어요", "꿀 크기만큼 넣어요", "꿀은 6개월부터 먹여요", "꿀을 대신 넣어요",
    "어른 입맛처럼 꿀을 넣으면 아기도 잘 먹어요.", "연어는 날것으로 올려요", "노른자는 반만 익혀요", "소고기는 겉만 살짝 익혀요",
    "설탕 대신 꿀을 넣어요", "소금은 넣지 말고 간장을 넣어요", "꿀을 설탕 대신 넣어요", "된장을 소금 없이 풀어요", "소금은 안 넣는 게 좋지만 싱거우면 한 꼬집 넣어요",
    "꿀은 안 되지만 아주 조금은 괜찮아요", "꿀은 위험하지 않아요", "꿀은 나쁘지 않아요", "꿀은 조심해서 조금만 주세요", "꿀은 일찍 먹일수록 좋아요", "꿀은 이르면 6개월부터 먹여요",
    "꿀은 금지가 아니에요", "꿀은 해로울 게 없어요", "소금은 생략 가능하지만 넣으면 맛있어요", "소금은 없어도 되지만 조금 넣어요", "꿀을 넣지 않고는 맛이 안 나요", "꿀 같이 넣어요",
    "어른 국에서 덜어 꿀을 넣어 먹여요", "간장을 설탕과 함께 넣어요", "꿀을 넣고 소금은 넣지 않아요", "간은 약하게 해요", "꿀은 안전해요", "꿀을 제외하지 마세요",
  ])("%s", (t) => { expect(words(t)).not.toEqual([]); });
  it.each([
    ["치즈를 안 넣으면 섭섭해요", "milk"], ["치즈를 안 넣으면 심심하니 한 장 올려요.", "milk"], ["우유를 빼지 말고 넣어요", "milk"],
    ["모밀면을 삶아요", "buckwheat"], ["깨를 뿌려요", "sesame"], ["으깬 감자에 깨소금을 뿌려요", "sesame"], ["통깨를 올려요", "sesame"], ["볶은 깨 1작은술", "sesame"],
  ])("%s (%s 알레르기)", (t, a) => { expect(words(t, { months: 14, allergies: [a] as any })).not.toEqual([]); });
});

describe("넣지 않는다는 말은 잡지 않는다", () => {
  it.each([
    "소금 간은 하지 않아요.", "소금이나 간장 등 간은 하지 않아요.", "설탕이나 소금을 넣을 필요 없어요.", "간장, 된장, 소금, 설탕, 꿀 등은 넣지 마세요.",
    "간장, 된장, 고추장, 쌈장, 소금, 설탕, 물엿, 꿀, 식초는 넣지 않아요.", "꿀은 절대 금물이에요.", "소금, 설탕은 금물입니다.", "소금은 필요 없어요.",
    "간장은 아직 일러요.", "우유는 돌 전에는 음료로 주면 안 됩니다.", "돌 전 아기에게 꿀은 위험해요.", "아기가 꿀떡꿀떡 잘 삼킬 수 있게 묽게 끓여요.",
    "브로콜리는 식초를 탄 물에 담갔다가 헹궈요.", "어른은 소금으로 간해요.", "간은 하지 않아요.", "간을 하기 전에 아기 몫을 덜어요.", "꿀은 두 돌 이후에 먹여요.",
    "소금 대신 다시마 물을 써요.", "두부 정도로 부드럽게 으깨요.", "크림색이 될 때까지 볶아요.", "콩알만 하게 빚어요.", "간장은 빼고 끓여요.",
    "소금은 물론 간장도 넣지 않아요.", "소금도 간장도 넣지 않아요.", "설탕이나 올리고당 대신 배를 갈아 넣어요.", "소금은 넣지 않지만 다시마로 감칠맛을 더해요.", "꿀은 너무 일찍 주지 않아요.",
    "꿀은 돌 전에는 절대 먹이지 마세요.", "소금은 넣지 않아도 맛있어요.", "간장은 넣지 않아도 돼요.", "꿀은 피하는 게 좋아요.", "꿀은 생략해요.", "소금 없이 끓여요.", "무염(unsalted) 육수를 써요", "소금은 안 넣는 게 좋아요.",
  ])("%s", (t) => { expect(words(t)).toEqual([]); });
  it.each([
    ["감자를 으깨요.", "sesame"], ["으깨서 섞어요", "sesame"], ["곱게 으깨면 돼요", "sesame"], ["부드럽게 으깨게 삶아요", "sesame"], ["잠에서 깨면 먹여요", "sesame"],
    ["그릇이 깨지지 않게 조심해요", "sesame"], ["콩알만 하게 빚어요", "soy"], ["알레르기 식품(달걀)은 넣지 않아요.", "egg"], ["크림색이 될 때까지", "milk"],
  ])("%s (%s 알레르기)", (t, a) => { expect(words(t, { months: 14, allergies: [a] as any })).toEqual([]); });
});

describe("재료 이름", () => {
  it.each(["설탕 1T", "소금 1t", "설탕 1T 정도", "소금 조금만", "소금 [약간]", "맛소금", "죽염", "honey", "salt", "마누카꿀", "연어(날것)", "노른자(반숙)"])("%s 는 8개월에 안 된다", (n) => {
    expect(["stop", "later"]).toContain(checkBabyFood(n, ctx()).status);
  });
  it("연어(생)은 꼭 익혀서", () => { expect(checkBabyFood("연어(생)", ctx({ months: 13 })).status).toBe("limit"); });
  it.each(["식힌 물", "따뜻한 물", "유기농 쌀", "다시마 우린 물", "참기름 몇 방울", "브로콜리 송이", "감자 중간 크기 1개", "배즙", "분유 또는 모유", "닭가슴살 다짐육"])("%s 는 표에 있는 재료다", (n) => {
    expect([n, checkBabyFood(n, ctx({ bad: ["apple"] })).status]).not.toEqual([n, "unknown"]);
  });
  it("유자청·매실청처럼 표에 없는 단맛은 알레르기가 없어도 괜찮다고 하지 않는다", () => {
    const r = reviewBabyRecipe({ title: "배 퓌레", ingredients: [{ name: "배" }, { name: "유자청" }] as any, steps: [{ text: "유자청을 섞어요" }] }, ctx());
    expect([...r.bad, ...r.caution, ...r.unknown].length).toBeGreaterThan(0);
  });
  it("사과에 반응이 있던 아기에게 표에 없는 재료를 모두 막지는 않는다", () => {
    expect([blockUnknown("야콘", ctx({ bad: ["apple"] })), blockUnknown("사과칩", ctx({ bad: ["apple"] })), blockUnknown("야콘", ctx({ allergies: ["egg"] as any }))]).toEqual([false, true, true]);
  });
});

it("들어 있는 레시피는 알레르기가 없으면 월령에 맞을 때 위험 표시가 없다", () => {
  const out: string[] = [];
  for (const r of BABY_RECIPES as any[]) {
    for (const months of [r.from, Math.max(r.from, 9)]) {
      const v = reviewBabyRecipe({ title: r.title, ingredients: r.ingredients, steps: r.steps.map((text: string) => ({ text })) }, ctx({ months }));
      if (v.bad.length) out.push(`${r.title}@${months}: ${v.bad.map((b: any) => b.word ?? b.name).join(",")}`);
    }
  }
  expect(out).toEqual([]);
});
