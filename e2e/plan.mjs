/**
 * 한 주 짜기 E2E: 우리 식단과 이유식 식단을 짜는 동안 다른 가족이 같은 날을 채워도 지우거나 겹치지 않는지,
 * 새 메뉴로 만든 레시피가 식단에 이어지는지, 짠 뒤에 적은 알레르기가 드러나는지 본다.
 * 준비는 run.mjs 와 같다 (에뮬레이터 + 가짜 Worker + Vite dev 서버). 자료는 에뮬레이터에 바로 넣는다
 * 실행: node e2e/plan.mjs
 */
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = "http://127.0.0.1:5173/";
const DB = "http://127.0.0.1:8080/v1/projects/demo-cook/databases/(default)/documents";
const shots = join(dirname(fileURLToPath(import.meta.url)), "shots");
mkdirSync(shots, { recursive: true });

// ---------- 에뮬레이터에 바로 읽고 쓰기 (보안 규칙을 건너뛰는 시험용 열쇠) ----------
const enc = (v) => v === null ? { nullValue: null } : typeof v === "string" ? { stringValue: v } : typeof v === "boolean" ? { booleanValue: v }
  : typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } }
    : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
const dec = (v) => "mapValue" in v ? Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, dec(x)])) : "arrayValue" in v ? (v.arrayValue.values ?? []).map(dec)
  : "integerValue" in v ? Number(v.integerValue) : Object.values(v)[0];
async function api(path, method = "GET", data) {
  const r = await fetch(`${DB}/${path}`, { method, headers: { authorization: "Bearer owner", "content-type": "application/json" }, ...(data ? { body: JSON.stringify({ fields: enc(data).mapValue.fields }) } : {}) });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.json();
}
const list = async (path) => ((await api(`${path}?pageSize=300`)).documents ?? []).map((d) => ({ id: d.name.split("/").pop(), ...dec({ mapValue: { fields: d.fields } }) }));
const put = (path, data) => api(path, "PATCH", data);

/** 화면이 먼저 바뀌고 서버에는 조금 뒤에 닿는다: 맞을 때까지 다시 읽는다 */
async function until(path, check) {
  let all = [];
  for (let i = 0; i < 20; i++) { all = await list(path); if (check(all)) return all; await new Promise((r) => setTimeout(r, 250)); }
  return all;
}
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (s, n) => { const [y, m, d] = s.split("-").map(Number); return iso(new Date(y, m - 1, d + n)); };
const today = iso(new Date());
// 무슨 요일에 돌려도 일곱 날이 다 남아 있게 다음 주에서 짠다
const monday = plus(today, 7 - ((new Date().getDay() + 6) % 7));
const week = Array.from({ length: 7 }, (_, i) => plus(monday, i));

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.setDefaultTimeout(12000);
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error" && !/favicon|net::ERR/.test(m.text())) errors.push(m.text()); });
page.on("dialog", (d) => d.accept());
const asked = [];
page.on("request", (r) => { if (r.url().endsWith("/suggest") && r.method() === "POST") asked.push(JSON.parse(r.postData())); });
process.on("uncaughtException", async (err) => {
  console.error("FAILED:", err.stack ?? err.message);
  try { await page.screenshot({ path: `${shots}/failure-plan.png` }); } catch {}
  console.log("errors so far:", errors);
  await browser.close(); process.exit(1);
});

// ---------- 준비: 가족, 레시피, 냉장고 ----------
const name = `식단네${Date.now() % 100000}`;
await page.goto(APP);
await page.getByText("Google로 시작하기").waitFor({ timeout: 20000 });
await page.evaluate((e) => window.__cookTest.signInAs(e, "짜는이"), `plan${Date.now()}@test.local`);
await page.getByText("새 가족 만들기").click();
await page.getByPlaceholder("가족 이름 (예: 김씨네)").fill(name);
await page.getByText("만들기", { exact: true }).click();
await page.getByRole("heading", { name: "레시피" }).waitFor();
const fam = (await list("families")).find((f) => f.name === name);
const base = `families/${fam.id}`;
const { id: _, ...famData } = fam;
const saveBaby = async (baby) => { famData.profile = { ...famData.profile, dislikes: ["땅콩"], ...(baby ? { baby } : {}) }; await put(base, famData); };
await saveBaby(null);
const now = new Date().toISOString();
const ing = (n, qty, unit, optional = false) => ({ name: n, key: n, qty, unit, scalable: true, optional, group: "주재료" });
const recipe = (title, ingredients) => ({ title, source: { type: "manual" }, servingsBase: 2, timeMinutes: 20, difficulty: "쉬움", tags: [], ingredients,
  steps: [{ order: 1, text: "끓여요", minutes: null, ingredientKeys: [] }], tips: [], folderId: null, favorite: false, photoUrl: null, cookedLog: [], createdAt: now, createdBy: "seed" });
await Promise.all([
  put(`${base}/recipes/r1`, recipe("두부찌개", [ing("두부", 1, "모")])),
  put(`${base}/recipes/r2`, recipe("두부 찌개", [ing("두부", 1, "모")])), // 이름이 같은 것은 한 번만
  put(`${base}/recipes/r3`, recipe("시금치무침", [ing("시금치", 1, "단"), ing("땅콩", 10, "g", true)])), // 빼도 되는 재료에 싫어하는 것
  put(`${base}/recipes/r4`, recipe("감자국", [ing("감자", 2, "개")])),
  ...[["두부", 1, "모", 12], ["감자", 6, "개", 40], ["고등어", 1, "마리", 1], ["애호박", 1, "개", 13]].map(([n, qty, unit, days], i) =>
    put(`${base}/fridge_items/f${i}`, { name: n, key: n, qty, unit, location: "냉장", category: "채소", emoji: "🥬", expiresAt: plus(today, days), expiresEstimated: false, addedAt: now, addedBy: "seed", source: "manual", memo: "" })),
]);

// ---------- 우리 식단 ----------
await page.locator("nav").getByText("뭐 먹지", { exact: true }).click();
await page.getByTestId("open-plan").click();
await page.getByTestId("plan-range").waitFor();
if (new Date().getDay() !== 0) await page.getByLabel("다음 주").click();
await page.getByTestId("plan-draft-open").click();
// 저장한 요리는 둘뿐이다 (같은 이름은 하나, 싫어하는 재료가 든 것은 빼고) → 나머지 닷새를 AI에게 한 번만 묻는다
await page.getByTestId("plan-setup").getByText("저장한 레시피로 모자란 5일에 AI가 골라요").waitFor();
await page.getByTestId("plan-setup").getByRole("button", { name: "7일 저녁 짜기" }).click();
const rows = page.getByTestId("plan-draft-row");
await page.getByTestId("plan-draft").waitFor();
assert.equal(await rows.count(), 7);
assert.equal(asked.length, 1);
// 두부는 두부찌개가 쓰고, 고등어는 그 전에 기한이 지난다
assert.deepEqual(asked[0].items.map((i) => i.name).sort(), ["감자", "애호박"]);
const draftText = await page.getByTestId("plan-draft").textContent();
assert.equal(draftText.split(/두부 ?찌개/).length - 1, 1);
assert.ok(!draftText.includes("시금치무침"));
await page.screenshot({ path: `${shots}/40-plan-draft.png` });
// 보고 있는 사이 다른 가족이 수요일을 정한다 → 그날은 넣지 않는다
await put(`${base}/meal_plans/other1`, { date: week[2], slot: "저녁", recipeId: "", title: "외식", servings: 2, createdBy: "dad", createdAt: now });
await page.getByText("그사이 정해졌어요 · 외식").waitFor();
await page.screenshot({ path: `${shots}/41-plan-draft-taken.png` });
await page.getByTestId("plan-draft").getByRole("button", { name: "식단에 넣기" }).click();
await page.getByTestId("toast").getByText("6끼를 식단에 넣었어요").waitFor();
let plans = await list(`${base}/meal_plans`);
assert.deepEqual(plans.map((p) => p.date).sort(), week);
assert.equal(plans.find((p) => p.date === week[2]).title, "외식");
await page.screenshot({ path: `${shots}/42-plan-week.png` });

// ---------- 새 메뉴 → 레시피로 만들고 이름을 고쳐 저장해도 식단에 이어진다 ----------
const idea = plans.find((p) => !p.recipeId && p.title !== "외식");
await page.locator(`[data-testid="plan-day"][data-date="${idea.date}"]`).getByTestId("plan-entry").getByText("새 메뉴").click();
await page.getByTestId("plan-entry-sheet").getByRole("button", { name: "레시피 만들기" }).click();
await page.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
await page.getByPlaceholder("요리 이름", { exact: true }).fill("우리집 특별 요리");
await page.getByText("저장", { exact: true }).click();
await page.getByRole("heading", { name: "재료", exact: true }).waitFor();
await page.getByLabel("뒤로").last().click();
await page.locator(`[data-testid="plan-day"][data-date="${idea.date}"]`).getByTestId("plan-entry").getByText("우리집 특별 요리").waitFor();
plans = await until(`${base}/meal_plans`, (all) => all.find((p) => p.id === idea.id)?.recipeId);
assert.ok(plans.find((p) => p.id === idea.id).recipeId, "식단 줄에 레시피가 이어진다");

// ---------- 이유식 ----------
const day = (n) => plus(today, n);
const ok = (n) => ({ name: n, firstAt: day(-40), result: "ok" });
const baby = { name: "", birth: day(-250), startedAt: day(-60), stage: null, allergies: [], tried: { rice: ok("쌀"), beef: ok("쇠고기 안심"), zucchini: ok("애호박"), sweet_potato: ok("고구마"), potato: ok("감자") } };
await saveBaby(baby);
await page.getByTestId("baby-plan-row").getByText("한 주 이유식 짜기").waitFor();
await page.getByTestId("baby-plan-row").click();
// 단계를 안 골랐으면 골라 달라고 한다
await page.getByText(/아직 단계를 고르지 않아 초기로 짜요/).waitFor();
await page.screenshot({ path: `${shots}/43-baby-week-empty.png` });
await page.getByRole("button", { name: "고르기" }).click();
await page.getByTestId("baby-stage-sheet").getByRole("button", { name: /중기/ }).click();
await page.getByTestId("baby-stage").getByText(/중기/).waitFor();
await page.getByTestId("baby-plan-draft-open").click();
const babyRows = page.getByTestId("baby-draft-row");
await babyRows.first().waitFor();
assert.equal(await babyRows.count(), 7);
await page.screenshot({ path: `${shots}/44-baby-draft.png` });
// 보고 있는 사이 다른 가족이 목요일 이유식을 넣는다 → 지우지 않고 그날을 뺀다
await put(`${base}/meal_plans/other2`, { date: week[3], slot: "점심", recipeId: "", title: "쇠고기미음", servings: 1, kind: "baby", babyId: "beef-gruel", createdBy: "dad", createdAt: now });
await page.getByText("그사이 다른 가족이 정한 날은 빼고 짰어요").waitFor();
assert.equal(await babyRows.count(), 6);
await page.getByTestId("baby-draft").getByRole("button", { name: "식단에 넣기" }).click();
await page.getByTestId("toast").getByText("이유식 6일을 넣었어요").waitFor();
let babies = (await list(`${base}/meal_plans`)).filter((p) => p.kind === "baby");
assert.deepEqual(babies.map((p) => p.date).sort(), week);
assert.ok(babies.some((p) => p.id === "other2"), "다른 가족이 넣은 줄이 남아 있다");
await page.screenshot({ path: `${shots}/45-baby-week.png` });
// 짠 뒤에 감자 이상 반응을 적으면 그날들이 드러나고, 다시 짜면 사라진다
famData.profile.baby = { ...baby, stage: "mid" };
await put(`${base}/meal_plans/bad1`, { date: week[6], slot: "점심", recipeId: "", title: "감자미음", servings: 1, kind: "baby", babyId: "potato-gruel", createdBy: "dad", createdAt: now });
await saveBaby({ ...baby, stage: "mid", tried: { ...baby.tried, potato: { ...ok("감자"), result: "bad", badAt: today } } });
await page.getByTestId("baby-plan-entry").getByText("감자: 반응 있었음").first().waitFor();
await page.screenshot({ path: `${shots}/46-baby-week-stop.png` });
await page.getByRole("button", { name: /^안 맞는 \d일 다시 짜기$/ }).click();
await babyRows.first().waitFor();
await page.getByTestId("baby-draft").getByRole("button", { name: "식단에 넣기" }).click();
await page.getByTestId("toast").getByText(/이유식 \d일을 넣었어요/).last().waitFor();
await page.getByRole("button", { name: /다시 짜기$/ }).waitFor({ state: "detached" });
babies = (await until(`${base}/meal_plans`, (all) => all.filter((p) => p.kind === "baby").length === 7)).filter((p) => p.kind === "baby");
assert.deepEqual(babies.map((p) => p.date).sort(), week, "하루에 한 줄씩, 겹친 줄 없이");
assert.ok(babies.every((p) => !/감자/.test(p.title.replace("고구마", ""))), babies.map((p) => p.title).join());

console.log("PLAN E2E OK");
console.log("console/page errors:", errors.length ? errors : "none");
await browser.close();
if (errors.length) process.exit(1);
