import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import handler, { type Env } from "../src/index";
import { refundUsage } from "../src/guard";
import { trendingRecipes } from "../src/trending";
import { fetchInstagramVideo } from "../src/instagram";
import { geminiUploadVideo } from "../src/ai/gemini";
import { makeSigner, PROJECT, SAMPLE_RECIPE, jsonResponse, claudeMessage } from "./helpers";

/** 하루 사용량: AI가 일을 했으면 세고, 하지 않았으면 돌려준다. 그리고 실패했을 때 보여 주는 말 */
let signer: Awaited<ReturnType<typeof makeSigner>>;
let token: string;
type Call = { url: string; body: any };
function stub(routes: { match: (u: string) => boolean; reply: (c: Call) => Response | Promise<Response> }[]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.url.startsWith("https://www.googleapis.com/service_accounts/v1/jwk/")) return jsonResponse({ keys: signer.jwks }, 200, { "cache-control": "max-age=3600" });
    const text = req.method === "GET" ? "" : await req.text();
    let body: any = null; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    const c = { url: req.url, body }; calls.push(c);
    const r = routes.find((x) => x.match(req.url));
    return r ? r.reply(c) : new Response("not found", { status: 404 });
  });
  return calls;
}
const isClaude = (u: string) => u.startsWith("https://api.anthropic.com/");
const gemini = (model: string) => (u: string) => u.includes(`/models/${model}:generateContent`);
const found = JSON.stringify({ hasRecipe: true, reason: "", dishName: "파스타", recipe: { ...SAMPLE_RECIPE, source: { type: "text" } } });
const env: Env = { FIREBASE_PROJECT_ID: PROJECT, ALLOWED_ORIGINS: "http://localhost:5173", ALLOWED_EMAILS: "me@example.com", ANTHROPIC_API_KEY: "sk-ant-test" };
function kv() {
  const m = new Map<string, string>();
  return { m, USAGE: { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => { m.set(k, v); } } as unknown as KVNamespace, mine: () => [...m].find(([k]) => k.startsWith("u:"))?.[1] };
}
const send = (path: string, body: unknown, e: Env, ctx: any = {}) => handler.fetch!(new Request(`https://api.test${path}`, {
  method: "POST", body: JSON.stringify(body), headers: { Origin: "http://localhost:5173", Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
}) as any, e, ctx);
beforeAll(async () => { signer = await makeSigner(); token = await signer.token(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const dead = { match: (u: string) => u.startsWith("https://dead.example.com/"), reply: () => new Response("gone", { status: 404 }) };
const yt = { match: (u: string) => u.startsWith("https://www.youtube.com/watch"), reply: () => new Response(`<meta property="og:title" content="브이로그">`, { headers: { "content-type": "text/html" } }) };

describe("하루 사용량", () => {
  it("AI가 웹을 읽고도 못 찾았으면 센 채로 둔다 (죽은 링크를 되풀이해 돈이 새지 않게)", async () => {
    const u = kv();
    stub([dead, { match: isClaude, reply: () => jsonResponse(claudeMessage("레시피 없음: 페이지가 없어요")) }]);
    const r = await send("/import/url", { url: "https://dead.example.com/1" }, { ...env, USAGE: u.USAGE });
    expect(r.status).toBe(502);
    expect(Number(u.mine())).toBeGreaterThan(0);
  });
  it("AI를 부르지 못했으면 돌려준다", async () => {
    const u = kv();
    stub([dead, { match: isClaude, reply: () => jsonResponse({ type: "error", error: { type: "overloaded_error", message: "busy" } }, 529) }]);
    expect((await send("/import/url", { url: "https://dead.example.com/1" }, { ...env, USAGE: u.USAGE })).status).toBe(502);
    expect(u.mine()).toBe("0");
  });
  it("웹에서 찾은 뒤 정리에 실패해도 센 채로 둔다", async () => {
    const u = kv();
    stub([{ match: isClaude, reply: (c) => (c.body.tools ? jsonResponse(claudeMessage("마늘은 약불에서 천천히")) : jsonResponse({ type: "error", error: { type: "overloaded_error", message: "busy" } }, 529)) }]);
    const r = await send("/recipe", { dish: "파스타", servings: 2, research: true }, { ...env, USAGE: u.USAGE });
    expect(r.status).toBeGreaterThanOrEqual(500);
    expect(Number(u.mine())).toBeGreaterThan(0);
  });
  it("유튜브 영상을 아무 AI도 읽지 못했으면 돌려준다", async () => {
    const u = kv();
    stub([yt, { match: gemini("main"), reply: () => jsonResponse({ error: { code: 400, message: "bad video", status: "INVALID_ARGUMENT" } }, 400) }]);
    const r = await send("/import/url", { url: "https://youtu.be/dQw4w9WgXcQ" }, { ...env, USAGE: u.USAGE, GEMINI_API_KEY: "g", GEMINI_MODEL: "main" });
    expect(await r.json()).toMatchObject({ model: "", result: { hasRecipe: false } });
    expect(u.mine()).toBe("0");
  });
  it("돌려주기: 방금 쓴 KV가 거절하면 한 번 더 하고, 센 날짜에서 뺀다", async () => {
    const m = new Map([["u:2026-12-23:a", "3"], ["t:2026-12-23", "9"]]);
    let refused = 0;
    const USAGE = { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => { if (refused++ < 2) throw new Error("KV PUT failed: 429"); m.set(k, v); } } as unknown as KVNamespace;
    await refundUsage({ USAGE } as any, "a", 2, Date.parse("2026-12-23T23:59:50+09:00"), 1);
    expect(Object.fromEntries(m)).toEqual({ "u:2026-12-23:a": "1", "t:2026-12-23": "7" });
  });
  it("자정을 넘겨 실패해도 센 날에서 뺀다", async () => {
    const night = Date.parse("2026-12-23T23:59:58+09:00");
    vi.useFakeTimers({ toFake: ["Date"], now: night });
    const u = kv();
    stub([{ match: isClaude, reply: () => { vi.setSystemTime(Date.parse("2026-12-24T00:00:05+09:00")); return jsonResponse({ type: "error", error: { type: "overloaded_error", message: "busy" } }, 529); } }]);
    const day = token;
    token = await signer.token({ iat: night / 1000 - 10, auth_time: night / 1000 - 10, exp: night / 1000 + 3600 });
    const { status } = await send("/recipe", { dish: "파스타", servings: 2 }, { ...env, USAGE: u.USAGE });
    token = day;
    expect(status).toBeGreaterThanOrEqual(500);
    const mine = [...u.m].filter(([k]) => k.startsWith("u:"));
    expect(mine).toHaveLength(1);
    expect(mine[0][0]).toContain("2026-12-23");
    expect(mine[0][1]).toBe("0");
  });
  it("이유식을 다시 만들다 AI가 붐벼도, 첫 번에 쓴 것은 센 채로 둔다", async () => {
    const u = kv();
    let n = 0;
    stub([{ match: isClaude, reply: () => (n++ === 0 ? jsonResponse(claudeMessage(JSON.stringify({ ...SAMPLE_RECIPE, title: "꿀죽", ingredients: [{ ...SAMPLE_RECIPE.ingredients[0], name: "꿀", key: "꿀" }] })))
      : jsonResponse({ type: "error", error: { type: "overloaded_error", message: "busy" } }, 529)) }]);
    const r = await send("/recipe", { dish: "죽", servings: 1, baby: { months: 8 } }, { ...env, USAGE: u.USAGE });
    expect(r.status).toBeGreaterThanOrEqual(500);
    expect(n).toBeGreaterThan(1);
    expect(Number(u.mine())).toBeGreaterThan(0);
  });
  it("유튜브 영상을 AI가 읽다가 잘렸으면 센 채로 둔다", async () => {
    const u = kv();
    stub([yt, { match: gemini("main"), reply: () => jsonResponse({ candidates: [{ content: { parts: [{ text: "{" }] }, finishReason: "MAX_TOKENS" }] }) }]);
    await send("/import/url", { url: "https://youtu.be/dQw4w9WgXcQ" }, { ...env, USAGE: u.USAGE, GEMINI_API_KEY: "g", GEMINI_MODEL: "main" });
    expect(Number(u.mine())).toBeGreaterThan(0);
  });
  it("요청이 끝날 때까지 뒷정리를 붙잡아 둔다", async () => {
    let answer!: (r: Response) => void;
    let asked!: () => void;
    const started = new Promise<void>((r) => { asked = r; });
    stub([{ match: isClaude, reply: () => { asked(); return new Promise<Response>((r) => { answer = r; }); } }]);
    const held: Promise<unknown>[] = [];
    const res = send("/recipe", { dish: "파스타", servings: 2 }, env, { waitUntil: (p: Promise<unknown>) => held.push(p) });
    await started;
    expect(held).toHaveLength(1);
    let done = false;
    void held[0].then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(false);
    answer(jsonResponse(claudeMessage(JSON.stringify(SAMPLE_RECIPE))));
    expect((await res).status).toBe(200);
    await expect(held[0]).resolves.toBeUndefined();
  });
});

describe("영상·페이지", () => {
  it("유튜브도 첫 모델이 붐비면 다음 모델로 본다", async () => {
    const calls = stub([yt, { match: gemini("main"), reply: () => jsonResponse({ error: { code: 503, message: "busy", status: "UNAVAILABLE" } }, 503) },
      { match: gemini("backup"), reply: () => jsonResponse({ candidates: [{ content: { parts: [{ text: found }] }, finishReason: "STOP" }] }) }]);
    const r = await send("/import/url", { url: "https://youtu.be/dQw4w9WgXcQ" }, { ...env, GEMINI_API_KEY: "g", GEMINI_MODEL: "main", GEMINI_FALLBACK_MODEL: "backup" });
    expect(await r.json()).toMatchObject({ via: "youtube_video", model: "backup", result: { hasRecipe: true } });
    expect(calls.filter((c) => c.url.includes(":generateContent"))).toHaveLength(2);
  });
  it("머리글만 보내고 끊긴 페이지는 서버 오류가 아니라 못 연 페이지다", async () => {
    stub([{ match: (u) => u.startsWith("https://slow.example.com/"), reply: () => new Response(new ReadableStream({ start(c) { c.error(new DOMException("The operation timed out", "TimeoutError")); } }), { headers: { "content-type": "text/html" } }) },
      { match: isClaude, reply: () => jsonResponse(claudeMessage("레시피 없음")) }]);
    const r = await send("/import/url", { url: "https://slow.example.com/1" }, env);
    expect(r.status).toBe(502);
    expect(await r.json()).toMatchObject({ code: "fetch_failed", error: expect.stringContaining("너무 느려") });
  });
  it("유튜브 검색이 끊기면 까닭을 말하고, 키는 기록하지 않는다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = (async (u: any) => { throw new TypeError(`fetch failed ${u}`); }) as typeof fetch;
    const e = await trendingRecipes({ YOUTUBE_API_KEY: "secret-key" }, null, Date.now(), f).catch((x) => x);
    expect(e).toMatchObject({ status: 502 });
    expect(JSON.stringify(warn.mock.calls) + e.message).not.toContain("secret-key");
    warn.mockRestore();
  });
});

describe("끊긴 연결", () => {
  it("릴스 영상은 느려도 끝까지 받고, 30초 넘게 멈추면 끊는다", async () => {
    vi.useFakeTimers();
    let signal!: AbortSignal, push!: ReadableStreamDefaultController<Uint8Array>;
    const f = (async (_u: any, init: any) => { signal = init.signal; return new Response(new ReadableStream<Uint8Array>({ start(c) { push = c; } }), { headers: { "content-type": "video/mp4" } }); }) as typeof fetch;
    const v = (await fetchInstagramVideo("https://scontent.cdninstagram.com/v/a.mp4", f))!;
    const reader = v.body.getReader();
    for (let i = 0; i < 4; i++) { const got = reader.read(); await vi.advanceTimersByTimeAsync(25_000); push.enqueue(new Uint8Array(10)); expect((await got).value).toHaveLength(10); }
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(signal.aborted).toBe(true);
  });
  it("영상 올리기가 끊기면 '서버 오류'가 아니라 올리지 못했다고 알린다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
    await expect(geminiUploadVideo("k", new Uint8Array(2000), "video/mp4", f)).rejects.toMatchObject({ status: 502, message: expect.stringContaining("올리지 못했어요") });
    warn.mockRestore();
  });
});

describe("실패했을 때 보여 주는 말", () => {
  const fail = (status: number, type: string, message: string) => stub([{ match: isClaude, reply: () => jsonResponse({ type: "error", error: { type, message } }, status) }]);
  it("크레딧이 떨어지면 무엇을 해야 하는지 알린다", async () => {
    fail(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API.");
    const j = await (await send("/recipe", { dish: "파스타" }, env)).json() as any;
    expect(j.code).toBe("ai_credit");
    expect(j.error).toMatch(/크레딧/);
  });
  it("오류 본문(JSON)을 그대로 보이지 않는다", async () => {
    fail(403, "permission_error", "This key cannot use the model");
    const j = await (await send("/recipe", { dish: "파스타" }, env)).json() as any;
    expect(j.error).toContain("This key cannot use the model");
    expect(j.error).not.toContain("{");
  });
});

describe("긴 레시피", () => {
  const long = { ...SAMPLE_RECIPE, tips: Array.from({ length: 14 }, (_, i) => `${i}`.padEnd(900, "가")), tags: Array.from({ length: 12 }, (_, i) => `태그${i}`), steps: [{ order: 1, text: "나".repeat(3000), minutes: null, ingredientKeys: [] }] };
  it("팁·순서가 길거나 많아도 막지 않고 잘라서 묻는다", async () => {
    const calls = stub([{ match: isClaude, reply: () => jsonResponse(claudeMessage(JSON.stringify({ answer: "네", followups: [] }))) }]);
    const r = await send("/ask", { recipe: long, servings: 2, question: "괜찮아?", history: [{ q: "전에", a: "다".repeat(5000) }] }, env);
    expect(r.status).toBe(200);
    const sent = JSON.stringify(calls[0].body);
    expect(sent).not.toContain("나".repeat(2001));
    expect(sent).not.toContain("다".repeat(1501));
  });
});
