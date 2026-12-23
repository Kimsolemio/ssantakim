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
