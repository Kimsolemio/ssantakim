import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import handler, { type Env } from "../src/index";
import { makeSigner, PROJECT, SAMPLE_RECIPE, jsonResponse, claudeMessage } from "./helpers";

let signer: Awaited<ReturnType<typeof makeSigner>>;
let token: string;
function stubFetch(answers: unknown[]) {
  const calls: any[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.url.startsWith("https://www.googleapis.com/service_accounts/v1/jwk/")) return jsonResponse({ keys: signer.jwks }, 200, { "cache-control": "max-age=3600" });
    calls.push(JSON.parse(await req.text()));
    return jsonResponse(claudeMessage(JSON.stringify(answers[Math.min(calls.length - 1, answers.length - 1)])));
  });
  return calls;
}
const env: Env = { FIREBASE_PROJECT_ID: PROJECT, ALLOWED_ORIGINS: "http://localhost:5173", ALLOWED_EMAILS: "me@example.com", ANTHROPIC_API_KEY: "sk-ant-test" };
const post = (path: string, body: unknown) => handler.fetch!(new Request(`https://api.test${path}`, {
  method: "POST", body: JSON.stringify(body), headers: { Origin: "http://localhost:5173", Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
}) as any, env, {} as any);
beforeAll(async () => { signer = await makeSigner(); token = await signer.token(); });
afterEach(() => vi.unstubAllGlobals());

const systemOf = (c: any): string => (typeof c.system === "string" ? c.system : c.system.map((x: any) => x.text).join(""));
const userOf = (c: any): string => c.messages[0].content.find((p: any) => p.type === "text").text;
const baby = { months: 7, allergies: ["egg"], ok: ["rice", "potato", "beef", "kelp"], bad: ["apple"] };
const s = (title: string, uses: string[], missing: string[] = []) => ({ title, uses, missing, reason: "", timeMinutes: 20, difficulty: "쉬움", tags: [] });
const ing = (name: string) => ({ name, key: name, qty: 10, unit: "g", scalable: true, optional: false, group: "주재료" });
const recipe = (title: string, names: string[]) => ({ ...SAMPLE_RECIPE, title, ingredients: names.map(ing), tags: ["죽"] });

describe("이유식 추천", () => {
  it("지금 먹일 수 있는 냉장고 재료만 보내고, 규칙을 어긴 추천은 버린다", async () => {
    const calls = stubFetch([{ suggestions: [
      s("감자 소고기죽", ["감자", "한우 안심"]),
      s("애호박 감자죽", ["감자", "애호박"]),
      s("사과 감자죽", ["감자"], ["사과"]),             // 이상 반응이 있던 재료
      s("감자 달걀죽", ["감자"], ["달걀노른자"]),        // 알레르기
      s("꿀 감자 무스", ["감자"]),                      // 이름에 꿀
      s("감자조림", ["감자"], ["간장"]),                // 월령 전 양념
      s("애호박 브로콜리죽", ["애호박"], ["브로콜리"]),   // 처음 먹이는 재료 두 가지
      s("감자 신기한죽", ["감자"], ["처음 보는 가루"]),   // 모르는 재료
    ] }]);
    const items = ["감자", "한우 안심", "애호박", "사과", "계란", "간장", "신김치", "우유"].map((name) => ({ name }));
    const r = await post("/suggest", { items, mustUse: ["감자", "사과"], servings: 1, count: 5, baby, profile: { staples: ["간장", "소금"], dislikes: [] } });
    expect(r.status).toBe(200);
    const j = await r.json() as any;
    expect(j.suggestions.map((x: any) => x.title)).toEqual(["감자 소고기죽", "애호박 감자죽"]);
    expect(j.dropped).toBe(6);
    const msg = userOf(calls[0]);
    expect(msg).toContain("- 감자");
    for (const no of ["사과", "계란", "간장", "신김치", "우유"]) expect(msg).not.toContain(no);
    const sys = systemOf(calls[0]);
    for (const t of ["생후 7개월", "알레르기: 달걀", "이상 반응이 있었던 재료: 사과", "먹어 본 재료: 쌀, 감자", "꿀은 익혀도 안 됩니다"]) expect(sys).toContain(t);
    expect(/쓸 수 있는 재료: ([^\n]*)/.exec(sys)![1]).not.toMatch(/사과|달걀|소금|꿀|우유/);
  });
  it("개월 수가 없거나 이상하면 거절한다", async () => {
    stubFetch([{ suggestions: [] }]);
    expect((await post("/suggest", { items: [], baby: { months: 200 } })).status).toBe(400);
  });
});

describe("이유식 레시피", () => {
  it("안 되는 재료가 있으면 이유를 알려 주고 한 번 다시 만든다", async () => {
    const calls = stubFetch([recipe("감자죽", ["불린 쌀", "감자", "소금"]), recipe("감자죽", ["불린 쌀", "감자", "물"])]);
    const r = await post("/recipe", { dish: "감자죽", servings: 1, baby, research: true });
    expect(r.status).toBe(200);
    const j = await r.json() as any;
    expect(calls).toHaveLength(2);
    expect(userOf(calls[1])).toContain("소금(13개월부터)");
    expect(j.recipe.tags[0]).toBe("이유식");
    expect(j.recipe.ingredients.map((i: any) => i.name)).toEqual(["불린 쌀", "감자", "물"]);
  });
  it("다시 만들어도 안 되면 보여 주지 않는다", async () => {
    stubFetch([recipe("꿀감자", ["감자", "꿀"])]);
    const r = await post("/recipe", { dish: "꿀감자", servings: 1, baby });
    expect(r.status).toBe(422);
    expect((await r.json() as any).error).toContain("꿀(돌 전 금지)");
  });
  it("이유식이 아니면 예전과 같다", async () => {
    const calls = stubFetch([recipe("찌개", ["소금", "감자"])]);
    const r = await post("/recipe", { dish: "찌개", servings: 2 });
    expect(r.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(systemOf(calls[0])).not.toContain("이유식 규칙");
    expect((await r.json() as any).recipe.tags).toEqual(["죽"]);
  });
});

describe("바꾸기·물어보기", () => {
  it("어른 레시피를 이유식으로 바꾼다", async () => {
    const calls = stubFetch([{ summary: "간을 뺐어요", recipe: recipe("감자 소고기죽", ["불린 쌀", "감자", "다진 소고기"]) }]);
    const r = await post("/adapt", { recipe: SAMPLE_RECIPE, instruction: "이유식으로", servings: 1, baby });
    expect(r.status).toBe(200);
    expect(systemOf(calls[0])).toContain("간하기 전에");
    expect((await r.json() as any).recipe.tags).toContain("이유식");
  });
  it("물어보기에는 월령과 응급 안내가 들어간다", async () => {
    const calls = stubFetch([{ answer: "아직 안 돼요.", followups: [] }]);
    expect((await post("/ask", { recipe: SAMPLE_RECIPE, servings: 1, question: "소금 넣어도 돼요?", baby })).status).toBe(200);
    expect(systemOf(calls[0])).toMatch(/생후 7개월[\s\S]*119/);
  });
});

describe("AI가 재료 목록 밖에 숨겨 넣은 재료", () => {
  const steps = (r: any, ...texts: string[]) => ({ ...r, steps: texts.map((text, i) => ({ order: i + 1, text, minutes: null, ingredientKeys: [] })) });
  const ok = () => steps(recipe("감자죽", ["불린 쌀", "감자"]), "감자를 삶아 으깨요.");

  it("만드는 법에만 꿀이 나와도 다시 만들고, 또 나오면 보여 주지 않는다", async () => {
    const bad = steps(recipe("감자죽", ["불린 쌀", "감자"]), "감자를 삶아요.", "감자에 꿀 1큰술을 넣고 섞어요.");
    const calls = stubFetch([bad, ok()]);
    const r = await post("/recipe", { dish: "감자죽", servings: 1, baby });
    expect(r.status).toBe(200);
    expect(userOf(calls[1])).toContain("꿀(돌 전 금지)");
    vi.unstubAllGlobals();
    stubFetch([bad]);
    const again = await post("/recipe", { dish: "감자죽", servings: 1, baby });
    expect(again.status).toBe(422);
    expect(JSON.stringify(await again.json())).not.toContain("1큰술");
  });
  it("재료와 상관없는 문장에만 나오면 그 문장을 지우고, 다시 묻지 않는다", async () => {
    const calls = stubFetch([steps(recipe("감자죽", ["불린 쌀", "감자"]), "감자를 삶아 으깨요. 마지막에 꿀을 한 방울 둘러요.", "소금은 넣고 싶어도 참고 그냥 둬요.", "식혀서 줘요.")]);
    const r = await post("/recipe", { dish: "감자죽", servings: 1, baby });
    expect(r.status).toBe(200);
    expect(calls).toHaveLength(1);
    const { recipe: got } = await r.json() as any;
    expect(got.steps.map((x: any) => [x.order, x.text])).toEqual([[1, "감자를 삶아 으깨요."], [2, "식혀서 줘요."]]);
  });
  it("익히는 말이 함께 있는 문장은 지우지 않고 다시 만들게 한다", async () => {
    for (const t of ["소고기와 간장을 볶아요.", "간장을 넣고 10분 끓여요.", "고기에 소금을 뿌려요.", "속까지 하얗게 될 때까지 충분히 가열하고 소금을 살짝 뿌려요.", "가시를 하나도 남기지 않고 발라낸 뒤 간장을 살짝 발라요.", "한입 크기로 아주 작게 자른 뒤 소금을 뿌려요."]) {
      const calls = stubFetch([steps(recipe("소고기죽", ["불린 쌀", "한우 안심"]), t)]);
      expect([t, (await post("/recipe", { dish: "소고기죽", servings: 1, baby })).status]).toEqual([t, 422]);
      expect(calls).toHaveLength(2);
      vi.unstubAllGlobals();
    }
  });
  it("두 돌 전에는 간한 레시피를 받지 않는다", async () => {
    stubFetch([recipe("감자조림", ["감자", "간장"])]);
    expect((await post("/recipe", { dish: "감자조림", servings: 1, baby: { ...baby, months: 14 } })).status).toBe(422);
  });
  it("안 되는 재료가 나오는 팁과 메모만 지우고, 어른 몫 이야기는 남긴다", async () => {
    const r0 = { ...ok(), tips: ["소금을 한 꼬집 넣으면 맛있어요.", "소금은 넣지 않아요.", "덜어 낸 뒤 어른 몫은 간장으로 간해요."] };
    r0.ingredients[1] = { ...r0.ingredients[1], note: "버터에 볶은 것" } as any;
    const calls = stubFetch([r0]);
    const j = await (await post("/recipe", { dish: "감자죽", servings: 1, baby })).json() as any;
    expect(calls).toHaveLength(1);
    expect(j.recipe.tips).toEqual(["소금은 넣지 않아요.", "덜어 낸 뒤 어른 몫은 간장으로 간해요."]);
    expect(j.recipe.ingredients[1].note).toBeUndefined();
  });
  it("표에만 없는 재료는 확인하라고 적고, 알레르기가 있으면 막는다", async () => {
    const avocado = steps(recipe("아보카도 감자 무스", ["아보카도", "감자"]), "으깨 섞어요.");
    const calls = stubFetch([avocado]);
    const j = await (await post("/recipe", { dish: "아보카도 무스", servings: 1, baby: { ...baby, allergies: [], bad: [] } })).json() as any;
    expect(calls).toHaveLength(1);
    expect(j.recipe.tips[0]).toBe("아보카도: 이유식 표에 없는 재료예요. 먹이기 전에 확인해 주세요");
    expect((await post("/recipe", { dish: "아보카도 무스", servings: 1, baby })).status).toBe(422);
    vi.unstubAllGlobals();
    stubFetch([recipe("아몬드 감자", ["아몬드버터", "감자"])]);
    expect((await post("/recipe", { dish: "아몬드 감자", servings: 1, baby: { ...baby, allergies: [], bad: [] } })).status).toBe(422);
  });
  it("추천 이름·이유에 붙여 쓴 재료도 거른다", async () => {
    const names = ["두부간장조림", "두부 간장조림", "두부계란찜", "땅콩죽", "새우젓 두부찜"];
    stubFetch([{ suggestions: [...names.map((t) => s(t, ["두부"])), { ...s("두부무침", ["두부"]), reason: "꿀을 살짝 넣으면 잘 먹어요" }, s("두부 감자죽", ["두부", "감자"])] }]);
    const j = await (await post("/suggest", { items: [{ name: "두부" }, { name: "감자" }], servings: 1, count: 5, baby })).json() as any;
    expect(j.suggestions.map((x: any) => x.title)).toEqual(["두부 감자죽"]);
  });
  it("바꾸기 설명에 안 되는 재료를 넣었다는 말은 내보내지 않는다", async () => {
    stubFetch([{ summary: "꿀을 넣어 달게 했어요", recipe: ok() }]);
    const j = await (await post("/adapt", { recipe: SAMPLE_RECIPE, instruction: "더 달게", servings: 1, baby })).json() as any;
    expect(j.summary).toBe("7개월에 맞게 바꿨어요");
  });
  it("물어보기: 위험한 답에는 경고를 앞에, 119 안내가 있으면 뒤에 붙인다", async () => {
    const ask = async (answer: string) => {
      vi.unstubAllGlobals(); stubFetch([{ answer, followups: [] }]);
      return (await (await post("/ask", { recipe: SAMPLE_RECIPE, servings: 1, question: "달게 하려면?", baby })).json() as any).answer as string;
    };
    expect(await ask("꿀을 조금 넣으면 돼요.")).toMatch(/^\*\*7개월 아기에게 안 되는 재료가 나왔어요: 꿀/);
    expect(await ask("꿀은 절대 넣지 마세요. 배를 갈아 넣어요.")).toBe("꿀은 절대 넣지 마세요. 배를 갈아 넣어요.");
    expect(await ask("숨을 잘 못 쉬면 바로 119에 전화해요. 땅콩을 먹었다고 말해요.")).toMatch(/^숨을 잘 못 쉬면 바로 119/);
  });
  it("대체 재료: 지금 먹일 수 있는 것만 보내고 보여 준다", async () => {
    const opt = (name: string, how = "비슷해요") => ({ name, fromFridge: true, amount: "조금", how });
    const calls = stubFetch([{ items: [{ ingredient: "분유물", options: [opt("우유"), opt("꿀"), opt("아몬드밀크"), opt("감자", "꿀을 섞어 넣어요"), opt("고구마")], skippable: false }] }]);
    const r = await post("/substitute", { title: "감자 수프", all: ["감자", "분유물"], missing: [{ name: "분유물", qty: 50, unit: "ml" }], fridge: ["우유", "꿀", "고구마"], staples: ["소금", "간장"], baby });
    expect(r.status).toBe(200);
    expect((await r.json() as any).items[0].options.map((o: any) => o.name)).toEqual(["고구마"]);
    expect(systemOf(calls[0])).toContain("생후 7개월");
    for (const no of ["꿀", "소금", "간장"]) expect(userOf(calls[0])).not.toContain(no);
  });
});
