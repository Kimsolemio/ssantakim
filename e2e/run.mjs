/**
 * 2단계 E2E 시나리오 (Firebase 에뮬레이터 + 가짜 Worker + Vite dev 서버가 떠 있어야 한다. README "자동 테스트" 참고)
 * 실행: node e2e/run.mjs
 */
import { chromium } from "playwright";
import assert from "node:assert/strict";

const APP = "http://127.0.0.1:5173/";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const shots = join(dirname(fileURLToPath(import.meta.url)), "shots");
/** 가짜 Worker가 인스타 릴스 영상으로 내주는 파일 (e2e/mock-worker.mjs 와 같은 자리) */
const REEL_FILE = join(tmpdir(), "family-cook-reel.webm");
mkdirSync(shots, { recursive: true });

async function waitFor(url, label) {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(url); if (r.status < 500) return; } catch {} await new Promise((r) => setTimeout(r, 1000)); }
  throw new Error(`${label} not ready`);
}
await waitFor("http://127.0.0.1:9099/", "auth emulator");
await waitFor("http://127.0.0.1:8080/", "firestore emulator");
await waitFor(APP, "vite");
// 이전 실행 데이터 초기화
await fetch("http://127.0.0.1:8080/emulator/v1/projects/demo-cook/databases/(default)/documents", { method: "DELETE" });
await fetch("http://127.0.0.1:9099/emulator/v1/projects/demo-cook/accounts", { method: "DELETE" });
await fetch("http://127.0.0.1:8787/__mock/reset", { method: "POST" });

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors = [];
async function newUser(email, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${email}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|ERR_CONNECTION_REFUSED.*9099|net::ERR|status of 502|status of 422|status of 429/.test(m.text())) errors.push(`${email} console: ${m.text()}`); });
  page.on("dialog", (d) => d.accept());
  await page.goto(APP);
  await page.getByText("Google로 시작하기").waitFor({ timeout: 20000 });
  await page.evaluate(([e, n]) => window.__cookTest.signInAs(e, n), [email, name]);
  return page;
}

const pages = [];
const origNewUser = newUser;
async function newUserTracked(e, n) { const p = await origNewUser(e, n); pages.push(p); return p; }
process.on("uncaughtException", async (err) => {
  console.error("FAILED:", err.message);
  for (const [i, p] of pages.entries()) { try { await p.screenshot({ path: `${shots}/failure-${i}.png` }); } catch {} }
  console.log("errors so far:", errors);
  await browser.close(); process.exit(1);
});
// ---------- 사용자 1: 가족 생성 ----------
const mom = await newUserTracked("mom@test.local", "엄마");
await mom.getByText("새 가족 만들기").click();
await mom.getByPlaceholder("가족 이름 (예: 김씨네)").fill("테스트네");
await mom.getByText("만들기", { exact: true }).click();
await mom.getByRole("heading", { name: "레시피" }).waitFor();
await mom.screenshot({ path: `${shots}/01-recipes-empty.png` });

// 초대 코드 읽기 + 가족 취향 저장
await mom.getByLabel("우리 가족").click();
const code = (await mom.getByTestId("invite-code").textContent()).trim();
assert.match(code, /^[A-Z0-9]{6}$/);
await mom.getByTestId("usage-left").getByText("36회").waitFor();
// 취향은 바뀔 때마다 저장된다
await mom.getByRole("switch", { name: "아이와 함께 먹어요" }).click();
await mom.getByTestId("toast").getByText("저장했어요").waitFor();
await mom.getByRole("button", { name: /^싫어하는 재료/ }).click();
await mom.getByPlaceholder("쉼표로: 고수, 오이").fill("고수");
await mom.getByRole("button", { name: "저장", exact: true }).click();
await mom.getByRole("button", { name: /^싫어하는 재료\s*고수/ }).waitFor();
await mom.screenshot({ path: `${shots}/02-family-menu.png` });
await mom.getByLabel("뒤로").click();

// ---------- AI 레시피 생성 → 편집 → 저장 ----------
await mom.getByTestId("open-generate").click();
await mom.getByPlaceholder(/알리오올리오/).fill("알리오올리오");
await mom.getByLabel("인분 늘리기").click(); // 2 → 3
await mom.getByLabel("추가 요청").fill("덜 맵게");
await mom.screenshot({ path: `${shots}/03-generate.png` });
await mom.getByText("레시피 만들기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 20000 });
assert.equal(await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue(), "알리오올리오");
await mom.screenshot({ path: `${shots}/04-editor.png`, fullPage: false });
// 편집: 팁 하나 추가
await mom.getByText("팁 추가", { exact: true }).click();
await mom.locator("section").filter({ hasText: "팁" }).locator("input").last().fill("남은 면수는 버리지 마세요.");
await mom.getByText("저장", { exact: true }).click();

// ---------- 상세: 스케일링 ----------
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.screenshot({ path: `${shots}/05-detail.png` });
const amountOf = async (name) => (await mom.locator("li", { hasText: name }).first().locator("span").last().textContent()).trim();
// 3인분으로 저장한 레시피도 우리 집 기본 인분(2)으로 열린다
assert.equal(await amountOf("스파게티면"), "200g", "가족 기본 2인분으로 열기");
await mom.getByText("기준 3인분에서 자동 환산했어요").waitFor();
await mom.getByLabel("인분 늘리기").click(); // 2 → 3
assert.equal(await amountOf("스파게티면"), "300g", "3인분 기준 저장");
await mom.getByLabel("인분 늘리기").click(); // 3 → 4
assert.equal(await amountOf("스파게티면"), "400g");
assert.equal(await amountOf("마늘"), "16쪽"); // 12*4/3
assert.equal(await amountOf("소금"), "약간", "scalable=false 는 그대로");
await mom.getByText(/자동 환산했어요/).waitFor();
await mom.screenshot({ path: `${shots}/06-detail-scaled.png` });
// ---------- 쿡 모드 (3단계) ----------
await mom.getByRole("button", { name: "요리 시작", exact: true }).click();
await mom.getByText("1 / 5 단계").waitFor();
assert.match(await mom.getByTestId("step-text").textContent(), /큰 냄비에 물 2L/);
// 단계 재료: 4인분 환산된 스파게티면 400g, 소금 약간
const cookMain = mom.locator("main");
await cookMain.locator("li", { hasText: "스파게티면" }).getByText("400g").waitFor();
await cookMain.locator("li", { hasText: "소금" }).getByText("약간", { exact: true }).waitFor();
// 타이머 시작 → 상단 타이머 바에 9:00 근처로 카운트
await mom.getByText("9분 타이머 시작").click();
await mom.getByTestId("step-timer").waitFor();
await mom.waitForTimeout(1500);
assert.match(await mom.getByTestId("step-timer").textContent(), /8:5\d/);
await mom.getByText("+1분").click();
assert.match(await mom.getByTestId("step-timer").textContent(), /9:5\d/);
await mom.screenshot({ path: `${shots}/09-cook-step1.png` });
// 다음 → 2단계, 타이머는 계속 표시
await mom.getByText("다음", { exact: true }).click();
await mom.getByText("2 / 5 단계").waitFor();
await mom.getByTestId("timer-bar").waitFor();
await cookMain.locator("li", { hasText: "마늘" }).getByText("16쪽").waitFor();
await mom.getByText("이전", { exact: true }).click();
await mom.getByText("1 / 5 단계").waitFor();
for (let i = 0; i < 5; i++) await mom.getByText(/^(다음|마무리)$/).click();
await mom.getByText("요리 완료!").waitFor();
await mom.screenshot({ path: `${shots}/10-cook-done.png` });
await mom.getByRole("button", { name: "재료 정리하고 끝내기" }).click();
await mom.getByText("냉장고에서 뺄 재료가 없어요. 요리 기록만 남길게요.").waitFor();
await mom.getByText("요리 기록 남기기").click();
await mom.getByText(/요리 기록 1회/).waitFor({ timeout: 10000 });

// 즐겨찾기
await mom.getByLabel("즐겨찾기").click();
await mom.getByRole("button", { name: "즐겨찾기", pressed: true }).waitFor();
// 폴더 이동 (메뉴)
await mom.getByLabel("더보기").click();
await mom.getByText("레시피 관리").waitFor();
await mom.getByRole("button", { name: "닫기", exact: true }).click();
await mom.getByLabel("뒤로").click();
await mom.getByRole("heading", { name: "레시피" }).waitFor();
await mom.locator('li[data-favorite="true"]', { hasText: "알리오올리오" }).waitFor();

// 폴더 만들고 필터
await mom.getByLabel("폴더 관리").click();
await mom.getByPlaceholder(/새 폴더 이름/).fill("평일 저녁");
await mom.getByText("추가", { exact: true }).click();
await mom.locator("li", { hasText: "평일 저녁" }).waitFor();
await mom.getByRole("button", { name: "닫기", exact: true }).click();
await mom.getByText("평일 저녁").click(); // 폴더 필터 → 비어 있음
await mom.getByText("조건에 맞는 레시피가 없어요.").waitFor();
await mom.getByText("전체").click();

// 생성 실패 경로
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-generate").click();
await mom.getByPlaceholder(/알리오올리오/).fill("실패테스트");
await mom.getByText("레시피 만들기", { exact: true }).click();
await mom.getByText("AI 호출 실패 (테스트)").waitFor({ timeout: 10000 });
await mom.screenshot({ path: `${shots}/07-generate-error.png` });
await mom.getByRole("button", { name: "닫기", exact: true }).click();

// ---------- 가상 냉장고: 영수증으로 채우기 ----------
await mom.locator("nav").getByText("장보기", { exact: true }).click();
await mom.getByLabel("장볼 것 추가").fill("두부 1");
await mom.getByText("추가", { exact: true }).click();
await mom.getByTestId("shopping-row").filter({ hasText: "두부" }).waitFor();
await mom.locator("nav").getByText("냉장고", { exact: true }).click();
await mom.getByTestId("fridge").waitFor();
await mom.waitForTimeout(1200); // 문 열림
await mom.screenshot({ path: `${shots}/11-fridge-empty-open.png` });
await mom.getByTestId("open-receipt").click();
const fakeReceipt = await mom.screenshot({ type: "png" }); // 디코딩 가능한 실제 이미지면 된다
await mom.getByTestId("receipt-files").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: fakeReceipt });
await mom.getByTestId("receipt-thumbs").locator("li").first().waitFor();
await mom.screenshot({ path: `${shots}/12-receipt-picked.png` });
await mom.getByRole("button", { name: /^분석하기/ }).click();
await mom.getByText(/영수증을 읽는 중/).waitFor();
await mom.getByText(/14개를 찾았어요/).waitFor({ timeout: 15000 });
assert.equal(await mom.getByTestId("receipt-row").count(), 14, "non-food hidden by default");
await mom.screenshot({ path: `${shots}/13-receipt-review.png` });
await mom.getByText("식품이 아닌 항목 1개").click();
assert.equal(await mom.getByLabel("종량제봉투 넣기").isChecked(), false);
await mom.getByLabel("콜라 넣기").uncheck();
await mom.getByRole("button", { name: "냉장고에 넣기 (13개)" }).click();
await mom.getByTestId("toast").getByText("냉장고에 13개 넣었어요 · 장보기 1개 완료").waitFor();
await mom.waitForTimeout(400);
await mom.screenshot({ path: `${shots}/14-fridge-dropping.png` });
await mom.waitForTimeout(3200);
await mom.screenshot({ path: `${shots}/15-fridge-filled.png` });
const zoneNames = async (z) => (await mom.getByTestId(`zone-${z}`).getByTestId("fridge-item").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label").split(" ")[0]))).sort();
assert.deepEqual(await zoneNames("freezer"), ["만두", "아이스크림"]);
assert.deepEqual(await zoneNames("top"), ["달걀", "두부", "우유"]);
assert.deepEqual(await zoneNames("bottom"), ["고등어", "삼겹살"]);
assert.deepEqual(await zoneNames("crisper"), ["대파", "사과"]);
assert.deepEqual(await zoneNames("middle"), ["김치"]);
assert.deepEqual(await zoneNames("door"), ["간장"]);
assert.deepEqual(await zoneNames("pantry"), ["라면", "양파"]);
assert.equal(await mom.locator('[data-testid="fridge-item"][data-new="true"]').count(), 13);
// 유통기한: 영수증 날짜(어제) + 보관 기간. 우유 10일 → D-9, 고등어 2일 → D-1
assert.equal(await mom.getByTestId("zone-top").getByLabel(/^우유/).getAttribute("data-new"), "true");
assert.match(await mom.getByTestId("zone-bottom").getByLabel(/^고등어/).getAttribute("aria-label"), /D-1 추정/);
await mom.getByTestId("zone-top").getByLabel(/^우유/).click();
const today = new Date(); const exp = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 9);
const ymd = `${exp.getFullYear()}-${String(exp.getMonth() + 1).padStart(2, "0")}-${String(exp.getDate()).padStart(2, "0")}`;
assert.equal(await mom.locator('input[type="date"]').inputValue(), ymd);
await mom.getByRole("button", { name: "닫기", exact: true }).click();
// 7초 뒤 NEW 표시가 사라진다
await mom.waitForTimeout(4000);
assert.equal(await mom.locator('[data-testid="fridge-item"][data-new="true"]').count(), 0);
// 문 닫으면 임박 메모(고등어)가 붙어 있다
await mom.getByTestId("fridge-toggle").click();
await mom.waitForTimeout(900);
await mom.getByText(/고등어 ~D-1/).waitFor(); // 영수증 기한은 추정값
await mom.screenshot({ path: `${shots}/16-fridge-closed-magnets.png` });
await mom.getByTestId("fridge-toggle").click();
// 목록 보기에서도 보인다
await mom.getByRole("tab", { name: "목록" }).click();
await mom.locator("li", { hasText: "삼겹살" }).first().waitFor();
await mom.getByRole("tab", { name: "냉장고" }).click();

// 냉장고에 재료 하나
await mom.locator("nav").getByText("냉장고", { exact: true }).click();
await mom.getByRole("button", { name: "채우기", exact: true }).click();
await mom.getByText("직접 추가").click();
await mom.getByPlaceholder("재료 이름 (예: 대파)").fill("대파");
await mom.getByPlaceholder("수량").fill("2");
await mom.getByText("+3일").click();
await mom.getByText("저장", { exact: true }).click();
await mom.getByTestId("zone-crisper").getByLabel(/^대파 2개 D-3/).waitFor();

// ---------- 4단계: 냉장고 대조 → 장보기 → 요리 후 차감 → 장본 것 냉장고로 ----------
await mom.locator("nav").getByText("장보기", { exact: true }).click();
await mom.getByText("살 것이 없어요").waitFor(); // 영수증으로 산 두부는 장보기에서 지워졌다
assert.equal(await mom.getByTestId("shopping-row").count(), 0);
await mom.locator("nav").getByText("냉장고", { exact: true }).click();
for (const [name, qty, unit] of [["스파게티면", "500", "g"], ["깐마늘", "200", "g"], ["올리브유", "500", "ml"]]) {
  await mom.getByRole("button", { name: "채우기", exact: true }).click();
  await mom.getByText("직접 추가").click();
  await mom.getByPlaceholder("재료 이름 (예: 대파)").fill(name);
  await mom.getByPlaceholder("수량").fill(qty);
  await mom.locator("form select").first().selectOption(unit);
  await mom.getByText("저장", { exact: true }).click();
  await mom.getByLabel(new RegExp(`^${name} ${qty}${unit}`)).waitFor();
}
await mom.locator("nav").getByText("레시피", { exact: true }).click();
// 레시피 탭 머리: 사흘 안에 먹어야 할 재료 (고등어 D-1, 삼겹살 D-2, 대파 D-3)
assert.match(await mom.getByTestId("expiring-pill").getAttribute("aria-label"), /빨리 먹어야 할 재료 3개/);
await mom.locator("li", { hasText: "알리오올리오" }).first().click();
const status = (name) => mom.getByTestId("ingredient-row").filter({ hasText: name }).locator("[data-status]");
await mom.getByTestId("fridge-summary").waitFor();
assert.equal(await status("스파게티면").getAttribute("data-status"), "enough");
assert.equal(await status("마늘").getAttribute("data-status"), "unknown_amount"); // 12쪽 vs 200g → 양 확인
// 올리브오일 ↔ 올리브유: 이름이 달라 AI 이름 정리(olive_oil)가 끝나야 맞춰진다
await status("올리브오일").and(mom.locator('[data-status="enough"]')).waitFor({ timeout: 10000 });
// 소금은 기본 "늘 있는 양념" → 없음으로 세지 않는다
assert.equal(await status("소금").getAttribute("data-status"), "staple");
await mom.getByText("냉장고에 3/5개 있어요").waitFor();
await mom.getByText(/필수 재료는 다 있어요/).waitFor();
// 가족 설정에서 소금을 빼면 다시 "없음"
await mom.getByLabel("뒤로").click();
await mom.getByLabel("우리 가족").click();
await mom.getByRole("button", { name: /^늘 있는 양념/ }).click();
const staplesBox = mom.getByPlaceholder("소금, 설탕, 간장");
assert.match(await staplesBox.inputValue(), /^소금, 설탕/);
await staplesBox.fill((await staplesBox.inputValue()).replace(/^소금, /, ""));
await mom.getByRole("button", { name: "저장", exact: true }).click();
await mom.getByTestId("toast").getByText("저장했어요").waitFor();
await mom.getByLabel("뒤로").last().click();
await mom.locator("li", { hasText: "알리오올리오" }).first().click();
await mom.getByTestId("fridge-summary").waitFor();
await status("소금").and(mom.locator('[data-status="missing"]')).waitFor();
assert.equal(await status("페페론치노").getAttribute("data-status"), "missing");
await mom.getByText("냉장고에 3/6개 있어요").waitFor();
await mom.getByText("필수 재료 1개가 없거나 부족해요").waitFor();
await mom.screenshot({ path: `${shots}/17-recipe-fridge-check.png` });
await mom.getByRole("button", { name: "장보기에 담기", exact: true }).click();
assert.equal(await mom.getByLabel("페페론치노 담기").isChecked(), false, "선택 재료는 기본으로 빠진다");
assert.equal(await mom.getByLabel("소금 담기").isChecked(), true);
await mom.getByRole("button", { name: "1개 담기", exact: true }).click();
await mom.getByText(/장보기에 1개 담았어요/).waitFor();
// 6인분이면 스파게티면 600g 필요 → 100g 부족 (가족 기본 2인분으로 열리므로 네 번)
for (let i = 0; i < 4; i++) await mom.getByLabel("인분 늘리기").click();
await status("스파게티면").getByText("100g 부족").waitFor();
await mom.getByRole("button", { name: "장보기에 담기", exact: true }).click();
await mom.getByRole("button", { name: "2개 담기", exact: true }).click();
await mom.getByText(/장보기에 2개 담았어요 · 1개는 양만 더함/).waitFor();
await mom.getByLabel("인분 줄이기").click(); await mom.getByLabel("인분 줄이기").click(); await mom.getByLabel("인분 줄이기").click(); // 6 → 3
// 요리 → 차감
await mom.getByRole("button", { name: "요리 시작", exact: true }).click();
for (let i = 0; i < 5; i++) await mom.getByText(/^(다음|마무리)$/).click();
await mom.getByRole("button", { name: "재료 정리하고 끝내기" }).click();
await mom.getByTestId("useup-sheet").waitFor();
assert.equal(await mom.getByTestId("useup-row").count(), 3);
assert.equal(await mom.getByLabel("스파게티면 쓴 양").inputValue(), "300");
assert.equal(await mom.getByLabel("올리브유 쓴 양").inputValue(), "90"); // 6큰술 = 90ml
assert.equal(await mom.getByLabel("깐마늘 빼기").isChecked(), false, "단위가 달라 직접 입력해야 한다");
await mom.getByLabel("깐마늘 쓴 양").fill("50");
await mom.screenshot({ path: `${shots}/18-useup-sheet.png` });
await mom.getByRole("button", { name: "냉장고에서 3개 빼기" }).click();
await mom.getByText(/요리 기록 2회/).waitFor({ timeout: 10000 });
await mom.getByLabel("뒤로").click();
await mom.locator("nav").getByText("냉장고", { exact: true }).click();
await mom.getByLabel(/^스파게티면 200g/).waitFor();
await mom.getByLabel(/^깐마늘 150g/).waitFor();
await mom.getByLabel(/^올리브유 410ml/).waitFor();
// 장보기: 빠른 추가, 체크, 냉장고로
await mom.locator("nav").getByText("장보기", { exact: true }).click();
await mom.getByTestId("shopping-row").filter({ hasText: "소금" }).waitFor();
await mom.getByTestId("shopping-row").filter({ hasText: "스파게티면" }).getByText("100g").waitFor();
await mom.getByLabel("장볼 것 추가").fill("우유 2");
await mom.getByText("추가", { exact: true }).click();
await mom.getByTestId("shopping-row").filter({ hasText: "우유" }).getByText("2개").waitFor();
await mom.getByLabel("소금 담음").check();
await mom.getByLabel("스파게티면 담음").check();
await mom.getByText("담은 것 2").waitFor();
await mom.screenshot({ path: `${shots}/19-shopping.png` });
await mom.getByTestId("move-to-fridge").click();
assert.equal(await mom.getByTestId("move-row").count(), 2);
await mom.getByRole("button", { name: "2개 넣기", exact: true }).click();
await mom.getByTestId("toast").getByText("장본 것 2개를 냉장고에 넣었어요").waitFor();
await mom.getByTestId("fridge").waitFor();
assert.equal(await mom.locator('[data-testid="fridge-item"][data-new="true"]').count(), 2);
await mom.getByTestId("zone-pantry").getByLabel(/^스파게티면 100g/).waitFor(); // 곡물·면 → 실온
await mom.getByTestId("zone-door").getByLabel(/^소금/).waitFor();             // 소스·양념 → 문 칸
await mom.locator("nav").getByText("장보기", { exact: true }).click();
await mom.getByTestId("shopping-row").filter({ hasText: "우유" }).waitFor();
assert.equal(await mom.getByTestId("shopping-row").count(), 1, "장본 것은 장보기에서 빠지고 우유만 남는다");

// ---------- 5단계: 링크·캡션·사진으로 가져오기, 공유로 들어오기 ----------
await mom.locator("nav").getByText("레시피", { exact: true }).click();
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByLabel("링크").fill("https://youtu.be/mockRecipe1?si=share");
await mom.screenshot({ path: `${shots}/20-import-link.png` });
await mom.getByText("가져오기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
await mom.getByTestId("import-note").getByText(/유튜브 설명란에서 찾았어요 · 원본 링크가 함께 저장돼요/).waitFor();
assert.equal(await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue(), "유튜브 김치찌개");
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByText("유튜브", { exact: true }).waitFor();
assert.equal(await mom.getByRole("link", { name: "원본 보기" }).getAttribute("href"), "https://www.youtube.com/watch?v=mockRecipe1");
await mom.getByLabel("뒤로").click();

// 인스타 링크 → 캡션·사진 탭으로 전환 → 캡션 + 스크린샷
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByLabel("링크").fill("https://www.instagram.com/reel/C1abcDEF/");
await mom.getByText("가져오기", { exact: true }).click();
await mom.getByTestId("import-info").getByText(/인스타그램이 이 게시물 내용을/).waitFor();
assert.equal(await mom.getByLabel("원본 링크").inputValue(), "https://www.instagram.com/reel/C1abcDEF/");
await mom.getByLabel("캡션·본문").fill("#떡볶이 황금레시피\n떡 300g, 고추장 2큰술, 설탕 1큰술, 어묵 2장");
const shot = await mom.screenshot({ type: "png" });
await mom.getByTestId("import-files").setInputFiles({ name: "insta.png", mimeType: "image/png", buffer: shot });
await mom.getByLabel("사진 1 빼기").waitFor();
await mom.screenshot({ path: `${shots}/21-import-instagram.png` });
await mom.getByText("정리하기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
await mom.getByTestId("import-note").getByText(/붙여넣은 글에서 찾았어요/).waitFor();
await mom.getByText("저장", { exact: true }).click();
await mom.getByText("인스타그램", { exact: true }).waitFor();
await mom.getByLabel("뒤로").click();

// 레시피 없는 영상 → AI 레시피로 만들기 제안
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByLabel("링크").fill("https://www.youtube.com/watch?v=noRecipe001");
await mom.getByText("가져오기", { exact: true }).click();
await mom.getByTestId("import-miss").getByText("설명란에 레시피가 없어요").waitFor({ timeout: 15000 });
await mom.getByRole("button", { name: "‘김치볶음밥’ AI로 만들기" }).click();
assert.equal(await mom.getByPlaceholder(/알리오올리오/).inputValue(), "김치볶음밥");
await mom.getByRole("button", { name: "닫기", exact: true }).click();

// 공유로 들어오기: 안드로이드 공유 대상이 /share?text=… 로 앱을 연다 → 바로 가져오기
await mom.waitForTimeout(300); // 방금 닫은 시트의 뒤로가기 기록 정리가 끝나도록
await mom.goto(`${APP}share?title=${encodeURIComponent("10분 김치찌개")}&text=${encodeURIComponent("이거 맛있대 https://youtu.be/mockRecipe2")}`);
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 20000 });
assert.equal(new URL(mom.url()).pathname, "/", "공유 주소는 / 로 정리된다");
await mom.getByTestId("import-note").waitFor();
await mom.getByText("저장", { exact: true }).click();
assert.equal(await mom.getByRole("link", { name: "원본 보기" }).getAttribute("href"), "https://www.youtube.com/watch?v=mockRecipe2");
await mom.getByLabel("뒤로").click();
await mom.locator("li", { hasText: "인스타 떡볶이" }).waitFor();

// ---------- 비판 검토 반영: 저장 안 한 초안, 다 썼어요, 영수증 결과 보관 ----------
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-generate").click();
assert.match(await mom.getByTestId("ai-notice").textContent(), /Claude로 보내요/, "어느 AI로 가는지 알린다");
await mom.getByPlaceholder(/알리오올리오/).fill("새우볶음밥");
await mom.getByRole("button", { name: "레시피 만들기", exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
await mom.getByText("재료 추가", { exact: true }).click();
await mom.locator('input[placeholder="재료"]:focus').fill("새우젓");
await mom.screenshot({ path: `${shots}/22-editor-draft.png` });
await mom.getByLabel("뒤로").click(); // "저장하지 않고 닫을까요?" → 확인
await mom.getByTestId("pending-draft").getByText("새우볶음밥").waitFor();
await mom.waitForTimeout(500); // 닫을 때 부른 history.back() 이 끝나기 전에 새로 고치면 브라우저가 새로 고침을 취소한다
await mom.reload(); // 앱을 껐다 켜도 초안이 남는다
await mom.getByTestId("pending-draft").getByText("이어서").click();
assert.ok((await mom.getByPlaceholder("재료", { exact: true }).evaluateAll((es) => es.map((e) => e.value))).includes("새우젓"));
await mom.getByLabel("뒤로").click();
await mom.getByTestId("pending-draft").getByText("버리기").click();
await mom.getByTestId("pending-draft").waitFor({ state: "detached" });

await mom.locator("nav").getByText("냉장고", { exact: true }).click();
await mom.getByTestId("zone-crisper").getByLabel(/^사과/).click();
await mom.getByRole("button", { name: "다 먹었어요", exact: true }).click();
await mom.getByTestId("toast").getByText("장보기에 담기").click();
await mom.getByTestId("toast").getByText(/사과를 장보기에 담았어요/).waitFor();
assert.equal(await mom.getByTestId("zone-crisper").getByLabel(/^사과/).count(), 0);
await mom.getByRole("button", { name: "채우기", exact: true }).click();
await mom.getByTestId("open-receipt").click();
await mom.getByTestId("receipt-files").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: fakeReceipt });
await mom.getByRole("button", { name: /^분석하기/ }).click();
await mom.getByText(/14개를 찾았어요/).waitFor({ timeout: 15000 });
await mom.getByLabel("뒤로").click(); // 넣지 않고 닫기 → 확인
await mom.getByRole("button", { name: "채우기", exact: true }).click();
await mom.getByTestId("open-receipt").click();
await mom.getByTestId("pending-receipt").getByText(/넣지 않은 영수증 결과 14개/).waitFor();
await mom.getByTestId("pending-receipt").getByText("이어서").click();
assert.equal(await mom.getByTestId("receipt-row").count(), 14);
await mom.getByText("다시 찍기").click();
// 식재료 사진 모드 (냉장고 안·장본 것을 찍은 사진)
await mom.getByRole("tab", { name: "식재료 사진" }).click();
await mom.getByTestId("receipt-files").setInputFiles({ name: "food.png", mimeType: "image/png", buffer: fakeReceipt });
await mom.getByRole("button", { name: /^식재료 찾기/ }).click();
await mom.getByText(/3개를 찾았어요/).waitFor({ timeout: 15000 });
await mom.screenshot({ path: `${shots}/25-food-photo-review.png` });
// 냉장고에 이미 있는 달걀은 중복을 막으려고 기본으로 빠져 있다 → 이번엔 일부러 넣는다
await mom.getByTestId("receipt-row").filter({ hasText: "달걀" }).getByText("이미 냉장고에 있음").waitFor();
assert.equal(await mom.getByLabel("달걀 넣기").isChecked(), false);
await mom.getByLabel("달걀 넣기").check();
await mom.getByRole("button", { name: "냉장고에 넣기 (3개)" }).click();
await mom.getByTestId("toast").getByText(/냉장고에 3개 넣었어요/).waitFor();
await mom.getByTestId("zone-crisper").getByLabel(/^양배추 0\.5포기/).waitFor();
assert.doesNotMatch(await mom.getByLabel(/^달걀 10개/).first().getAttribute("aria-label"), /추정/, "포장에서 읽은 기한은 추정이 아니다");
await mom.locator("nav").getByText("장보기", { exact: true }).click();
await mom.getByTestId("shopping-row").filter({ hasText: "사과" }).waitFor();
await mom.locator("nav").getByText("레시피", { exact: true }).click();

// ---------- 6단계: 오늘 뭐 먹지 ----------
await mom.locator("nav").getByText("뭐 먹지", { exact: true }).click();
await mom.getByRole("heading", { name: "오늘 뭐 먹지?" }).waitFor();
// 휴대폰 화면에서도 오늘의 인기 레시피가 보인다 (가족 ID 머리글이 함께 가야 가짜 서버가 답한다)
await mom.getByTestId("trending").getByTestId("trending-card").first().waitFor();
const mackerel = mom.getByTestId("expiring-card").filter({ hasText: "고등어" });
await mackerel.getByLabel(/D-1 추정/).waitFor();
await mackerel.getByText("~D-1").waitFor();
await mackerel.click();
assert.equal(await mackerel.getAttribute("aria-pressed"), "true");
// 저장된 레시피 중 지금 만들 수 있는 것 (알리오올리오: 스파게티면·마늘·올리브유·소금이 냉장고에). 처음엔 3개만 보인다
const fitsAll = async () => { const more = mom.getByRole("button", { name: "모두 보기", exact: true }); if (await more.count()) await more.click(); };
await fitsAll();
await mom.getByTestId("fit-row").filter({ hasText: "알리오올리오" }).getByText("재료가 다 있어요").waitFor();
await mom.getByTestId("open-conditions").click();
await mom.getByRole("button", { name: "15분 안에" }).click();
await mom.getByLabel("빼고 싶은 재료").fill("오이");
await mom.getByRole("button", { name: "추가", exact: true }).click();
await mom.getByRole("button", { name: "오이 빼기 취소" }).waitFor();
await mom.screenshot({ path: `${shots}/23-today-form.png` });
await mom.getByRole("button", { name: "이 조건으로 추천받기" }).click();
await mom.getByTestId("suggest-card").first().waitFor({ timeout: 15000 });
assert.equal(await mom.getByTestId("suggest-card").count(), 5);
assert.match(await mom.getByTestId("suggest-card").first().textContent(), /꼭 쓰기: 고등어 \/ 분위기: 15분 안에 \/ 빼기: 오이/);
await mom.screenshot({ path: `${shots}/24-today-suggestions.png` });
const zucchini = mom.getByTestId("suggest-card").filter({ hasText: "두부 된장찌개" });
await zucchini.getByText(/살 것\s*애호박/).waitFor();
await zucchini.getByText("살 것 담기").click();
await zucchini.getByText("담았어요", { exact: true }).waitFor();
// 고른 메뉴로 바로 레시피 만들기 → 레시피 탭의 확인 화면
await mom.getByTestId("suggest-card").filter({ hasText: "고등어 구이" }).getByRole("button", { name: "레시피 만들기", exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
assert.equal(await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue(), "고등어 구이");
await mom.getByLabel("뒤로").click();
await mom.getByTestId("pending-draft").getByText("버리기").click();
// 다시 와도 추천이 남아 있고, "다른 메뉴로"는 다른 메뉴를 준다
await mom.locator("nav").getByText("뭐 먹지", { exact: true }).click();
await mom.getByTestId("suggest-card").filter({ hasText: "고등어 구이" }).waitFor();
await mom.getByRole("button", { name: "다른 메뉴", exact: true }).click();
await mom.getByTestId("suggest-card").filter({ hasText: "고등어 김치찜" }).waitFor({ timeout: 15000 });
assert.equal(await mom.getByTestId("suggest-card").filter({ hasText: "고등어 구이" }).count(), 0);
// 내 레시피 → 상세 (추천 결과를 닫고 처음 화면으로)
await mom.getByRole("button", { name: "처음으로" }).click();
await fitsAll();
await mom.getByTestId("fit-row").filter({ hasText: "알리오올리오" }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").click();
await mom.locator("nav").getByText("장보기", { exact: true }).click();
await mom.getByTestId("shopping-row").filter({ hasText: "애호박" }).getByText("두부 된장찌개").waitFor();

// ---------- 7단계: 이번 주 식단 → 부족한 재료 한 번에 장보기 ----------
const todayStr = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
const tomorrowStr = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
await mom.locator("nav").getByText("뭐 먹지", { exact: true }).click();
await mom.getByTestId("open-plan").click();
await mom.getByTestId("plan-range").waitFor();
// 일요일에는 다음 주가 먼저 열린다 → 오늘이 있는 이번 주로
if (new Date().getDay() === 0) await mom.getByRole("button", { name: /이번 주로$/ }).click();
const planDay = (d) => mom.locator(`[data-testid="plan-day"][data-date="${d}"]`);
await planDay(todayStr).getByRole("button", { name: /식단 추가$/ }).click();
await mom.getByTestId("plan-pick").getByRole("button", { name: "알리오올리오", exact: true }).click();
await mom.getByTestId("toast").getByText(/오늘 저녁에 알리오올리오를 넣었어요/).waitFor();
await planDay(todayStr).getByTestId("plan-entry").filter({ hasText: "알리오올리오" }).getByText("오늘 저녁").waitFor();
// 같은 날 점심도: 떡볶이 3인분 (이미 있는 날은 음식을 눌러 하나 더 넣는다)
await planDay(todayStr).getByTestId("plan-entry").filter({ hasText: "알리오올리오" }).click();
await mom.getByTestId("plan-entry-sheet").getByText("오늘 저녁 · 2인분").waitFor();
await mom.getByTestId("plan-entry-sheet").getByRole("button", { name: "이 날에 하나 더 넣기" }).click();
await mom.getByTestId("plan-pick").getByRole("radio", { name: "점심" }).click();
await mom.getByTestId("plan-pick").getByLabel("인분 늘리기").click(); // 2 → 3
await mom.getByTestId("plan-pick").getByRole("button", { name: "인스타 떡볶이", exact: true }).click();
await planDay(todayStr).getByTestId("plan-entry").filter({ hasText: "인스타 떡볶이" }).getByText("오늘 점심").waitFor();
// 점심이 저녁보다 위
assert.match(await planDay(todayStr).textContent(), /인스타 떡볶이.*알리오올리오/);
await mom.screenshot({ path: `${shots}/28-week-plan.png` });
// 스파게티면: 두 식단을 합치면 냉장고보다 많이 필요하다 (선택 재료 페페론치노는 빼고 센다)
await mom.getByTestId("plan-shopping").click();
const planRows = mom.getByTestId("plan-shopping-row");
const spaghettiRow = planRows.filter({ hasText: "스파게티면" });
await spaghettiRow.getByTestId("plan-buy").getByText(/^\d+g$/).waitFor();
assert.match(await spaghettiRow.textContent(), /집에 \d+g · 인스타 떡볶이 외 1/);
const spaghettiMore = (await spaghettiRow.getByTestId("plan-buy").textContent()).trim();
assert.equal(await planRows.filter({ hasText: "페페론치노" }).count(), 0);
await mom.screenshot({ path: `${shots}/29-plan-shopping.png` });
const nPlan = await planRows.count();
await mom.getByTestId("plan-shopping-sheet").getByRole("button", { name: /개 담기$/ }).click();
await mom.getByTestId("toast").getByText(/장보기에 \d+개 담았어요/).waitFor();
// 다 담으면 하단이 버튼 대신 한 줄 안내로 바뀐다
await mom.getByTestId("plan-shopping-done").getByText("부족한 재료는 장보기에 다 담았어요").waitFor();
// 식단의 요리를 열었다 돌아오면 식단 화면이 그대로 있다
await planDay(todayStr).getByTestId("plan-entry").filter({ hasText: "알리오올리오" }).click();
await mom.getByTestId("plan-entry-sheet").getByRole("button", { name: "레시피 보기" }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").last().click();
await mom.getByTestId("plan-range").waitFor();
// 빼기 → 되돌리기
await planDay(todayStr).getByTestId("plan-entry").filter({ hasText: "인스타 떡볶이" }).click();
await mom.getByTestId("plan-entry-sheet").getByRole("button", { name: /점심 인스타 떡볶이 빼기/ }).click();
await mom.getByTestId("toast").getByText("되돌리기").click();
await planDay(todayStr).getByTestId("plan-entry").filter({ hasText: "인스타 떡볶이" }).waitFor();
await mom.getByLabel("뒤로").click();
await mom.locator("nav").getByText("뭐 먹지", { exact: true }).click();
await mom.getByTestId("today-plan-row").filter({ hasText: "알리오올리오" }).waitFor();
await mom.locator("nav").getByText("장보기", { exact: true }).click();
await mom.getByTestId("shopping-row").filter({ hasText: "스파게티면" }).getByText(spaghettiMore).waitFor();
assert.ok(nPlan >= 1);
// 레시피 상세 → 더보기 → 식단에 넣기
await mom.locator("nav").getByText("레시피", { exact: true }).click();
await mom.locator("li", { hasText: "유튜브 김치찌개" }).first().click();
await mom.getByRole("button", { name: "식단에 넣기" }).click();
await mom.getByTestId("add-to-plan").getByRole("button", { name: /^내일/ }).click();
await mom.getByTestId("add-to-plan").getByRole("radio", { name: "아침" }).click();
await mom.getByTestId("add-to-plan").getByRole("button", { name: "식단에 넣기" }).click();
await mom.getByTestId("toast").getByText("내일 아침 식단에 넣었어요").waitFor();
await mom.getByLabel("뒤로").click();
await mom.locator("nav").getByText("레시피", { exact: true }).click();

// ---------- Claude 활용: 인기 레시피 찾아보기, AI 셰프에게 묻기, 레시피 바꾸기, 대체 재료 ----------
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-generate").click();
await mom.getByPlaceholder(/알리오올리오/).fill("크림파스타");
await mom.getByRole("switch", { name: "인기 레시피 찾아서 참고" }).click();
await mom.getByRole("button", { name: "레시피 만들기", exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByTestId("recipe-refs").getByText("참고 레시피 (mock)").waitFor();
// 물어보기
await mom.getByRole("button", { name: "셰프에게 묻기", exact: true }).click();
await mom.getByTestId("ask-sheet").getByRole("button", { name: "미리 만들어 둬도 돼?" }).click();
await mom.getByTestId("ask-answer").getByText(/중불에서 1분 더/).waitFor({ timeout: 10000 });
await mom.getByTestId("ask-sheet").getByRole("button", { name: "면수는 얼마나?" }).waitFor();
await mom.screenshot({ path: `${shots}/26-ask-chef.png` });
await mom.getByRole("button", { name: "닫기", exact: true }).click();
// 바꾸기 → 새 레시피로 확인 화면
await mom.getByRole("button", { name: "레시피 바꾸기", exact: true }).click();
await mom.getByTestId("adapt-sheet").getByRole("button", { name: "덜 맵게" }).click();
await mom.getByRole("button", { name: "바꾸기", exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
assert.equal(await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue(), "크림파스타 (덜 맵게)");
await mom.getByTestId("import-note").getByText(/AI가 바꿨어요: 고춧가루를 줄이고/).waitFor();
await mom.screenshot({ path: `${shots}/27-adapted-recipe.png` }); // 상세 위에 확인 화면이 보여야 한다
await mom.getByLabel("뒤로").last().click(); // 초안은 보관된다
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
// 없는 재료 → 대체 재료 찾기 (Claude)
await mom.getByTestId("ingredient-row").filter({ hasText: "페페론치노" }).locator("[data-status]").click();
await mom.getByTestId("substitute-button").click();
await mom.getByTestId("substitute-result").getByText("매운맛을 대신해요").waitFor({ timeout: 10000 });
await mom.getByRole("button", { name: "닫기", exact: true }).click();
// 쿡 모드에서도 묻기 (요리 모드 위에 뜬다)
await mom.getByRole("button", { name: "요리 시작", exact: true }).click();
await mom.getByLabel("AI 셰프에게 묻기").click();
// 쿡 모드 위의 시트는 쿡 모드처럼 어둡다 (body로 띄워도 테마를 이어받음)
assert.match(await mom.getByTestId("ask-sheet").locator("xpath=..").getAttribute("class"), /theme-dark/);
await mom.getByLabel("질문").fill("소금은 얼마나?");
await mom.getByRole("button", { name: "보내기" }).click();
await mom.getByTestId("ask-answer").getByText(/\(1단계\) 중불에서/).waitFor({ timeout: 10000 });
await mom.getByRole("button", { name: "닫기", exact: true }).click();
await mom.getByLabel("쿡 모드 닫기").click();
await mom.getByLabel("뒤로").click();
await mom.getByTestId("pending-draft").filter({ hasText: "크림파스타 (덜 맵게)" }).getByText("버리기").click();

// ---------- 사용자 2: 초대 코드로 참여 → 같은 데이터 ----------
const dad = await newUserTracked("dad@test.local", "아빠");
await dad.getByRole("button", { name: "초대 코드로 참여" }).click();
await dad.getByPlaceholder("초대 코드 6자리").fill(code);
await dad.getByText("참여하기").click();
await dad.getByRole("heading", { name: "레시피" }).waitFor({ timeout: 20000 });
await dad.locator("li", { hasText: "알리오올리오" }).waitFor();
await dad.locator("nav").getByText("냉장고", { exact: true }).click();
await dad.getByTestId("zone-crisper").getByLabel(/^대파 2개/).waitFor();
await dad.getByTestId("zone-freezer").getByLabel(/^만두/).waitFor();
await dad.locator("nav").getByText("장보기", { exact: true }).click();
await dad.getByTestId("shopping-row").filter({ hasText: "우유" }).waitFor();
await dad.screenshot({ path: `${shots}/08-dad-fridge.png` });

// 사용자 2가 레시피 수정 → 사용자 1 화면에 실시간 반영
await dad.locator("nav").getByText("레시피", { exact: true }).click();
await dad.locator("li", { hasText: "알리오올리오" }).click();
await dad.getByLabel("더보기").click();
await dad.getByText("수정하기").click();
await dad.getByPlaceholder("요리 이름", { exact: true }).fill("알리오올리오 (아빠 수정)");
await dad.getByText("저장", { exact: true }).click();
await dad.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.locator("nav").getByText("레시피", { exact: true }).click();
await mom.locator("li", { hasText: "알리오올리오 (아빠 수정)" }).waitFor({ timeout: 10000 });

// ---------- 인스타 공개 게시물 캡션 · 화면 녹화 영상 장면 ----------
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByLabel("링크").fill("https://www.instagram.com/p/OKpost123/");
await mom.getByText("가져오기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
await mom.getByTestId("import-note").getByText(/인스타 캡션에서 찾았어요/).waitFor();
assert.equal(await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue(), "인스타 캡션 떡볶이");
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").click();

// 글자가 바뀌는 6초짜리 영상을 만들어 (Playwright 화면 녹화) 올린다
const recCtx = await browser.newContext({ viewport: { width: 360, height: 640 }, recordVideo: { dir: shots, size: { width: 360, height: 640 } } });
const recPage = await recCtx.newPage();
await recPage.setContent(`<body style="margin:0;background:#fff;font:bold 44px sans-serif"><div id="t" style="padding:48px">떡 300g</div><script>let i=0;setInterval(()=>{document.getElementById("t").textContent=["떡 300g","고추장 2큰술","설탕 1큰술","물 400ml"][++i%4]},1500)</script></body>`);
await recPage.waitForTimeout(6500);
const recVideo = recPage.video();
await recCtx.close();
const videoPath = await recVideo.path();
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByRole("tab", { name: "캡션·사진" }).click();
await mom.getByTestId("import-video").setInputFiles(videoPath);
await mom.getByLabel("영상 장면 2 빼기").waitFor({ timeout: 30000 });
const frameCount = await mom.getByLabel(/^영상 장면 \d+ 빼기$/).count();
assert.ok(frameCount >= 2 && frameCount <= 12, `영상 장면 ${frameCount}장`);
assert.match(await mom.getByRole("img", { name: /^영상 장면 1$/ }).getAttribute("alt"), /영상 장면/);
await mom.screenshot({ path: `${shots}/30-import-video-frames.png` });
await mom.getByText("정리하기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
assert.equal(await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue(), `영상 장면 떡볶이 ${frameCount}장`);
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").click();

// AI 서버에 Gemini가 없으면 영상을 올리지 않고 장면 사진으로만 (위에서 그렇게 정리했다)
const MOCK = "http://127.0.0.1:8787";
assert.equal((await (await fetch(`${MOCK}/__mock/stats`)).json()).videoUploads, 0, "Gemini가 없으면 영상을 올리지 않는다");
// Gemini가 있으면: 영상을 통째로(소리까지) 보내고, 함께 붙여 넣은 글도 같이
await fetch(`${MOCK}/__mock/gemini`, { method: "POST", body: JSON.stringify({ mode: "on" }) });
await mom.waitForTimeout(500);
await mom.reload(); // 서버 설정을 다시 묻게
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByRole("tab", { name: "캡션·사진" }).click();
await mom.getByLabel("캡션·본문").fill("소리 레시피");
await mom.getByTestId("import-video").setInputFiles(videoPath);
await mom.getByLabel("영상 장면 2 빼기").waitFor({ timeout: 30000 });
await mom.getByText("정리하기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
await mom.getByTestId("import-note").getByText(/영상의 말소리와 화면 글자를 보고 정리했어요/).waitFor();
assert.equal(await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue(), "영상 통째로 video/webm 크기맞음 소리 레시피");
await mom.screenshot({ path: `${shots}/32-import-video-whole.png` });
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").click();
// Gemini 무료 한도에 걸리면 멈추지 않고 장면 사진으로 이어 간다
await fetch(`${MOCK}/__mock/gemini`, { method: "POST", body: JSON.stringify({ mode: "quota" }) });
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByRole("tab", { name: "캡션·사진" }).click();
await mom.getByTestId("import-video").setInputFiles(videoPath);
await mom.getByLabel("영상 장면 2 빼기").waitFor({ timeout: 30000 });
const quotaFrames = await mom.getByLabel(/^영상 장면 \d+ 빼기$/).count();
await mom.getByText("정리하기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
assert.equal(await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue(), `영상 장면 떡볶이 ${quotaFrames}장`);
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").click();
// 영상과 사진을 함께 넣으면 영상만 보내지 않고 장면 사진과 함께 한꺼번에
await fetch(`${MOCK}/__mock/gemini`, { method: "POST", body: JSON.stringify({ mode: "on" }) });
const uploadsBefore = (await (await fetch(`${MOCK}/__mock/stats`)).json()).videoUploads;
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByRole("tab", { name: "캡션·사진" }).click();
await mom.getByTestId("import-video").setInputFiles(videoPath);
await mom.getByLabel("영상 장면 2 빼기").waitFor({ timeout: 30000 });
await mom.getByTestId("import-files").setInputFiles({ name: "insta.png", mimeType: "image/png", buffer: shot });
await mom.getByText("정리하기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
assert.equal((await (await fetch(`${MOCK}/__mock/stats`)).json()).videoUploads, uploadsBefore, "사진이 섞이면 영상을 따로 올리지 않는다");
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").click();
// 장면을 하나라도 빼면(보이기 싫은 장면일 수 있다) 영상 전체를 보내지 않는다
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByRole("tab", { name: "캡션·사진" }).click();
await mom.getByTestId("import-video").setInputFiles(videoPath);
await mom.getByLabel("영상 장면 2 빼기").waitFor({ timeout: 30000 });
await mom.getByLabel("영상 장면 1 빼기").click();
await mom.getByText("정리하기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 15000 });
assert.equal((await (await fetch(`${MOCK}/__mock/stats`)).json()).videoUploads, uploadsBefore, "장면을 빼면 영상을 따로 올리지 않는다");
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").click();
await fetch(`${MOCK}/__mock/gemini`, { method: "POST", body: JSON.stringify({ mode: "off" }) });

// 캡션이 짧은 인스타 릴스 링크: 앱이 서버를 거쳐 영상을 받아 장면을 뽑아 정리한다 (방금 녹화한 영상을 릴스 대신 쓴다)
copyFileSync(videoPath, REEL_FILE);
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByLabel("링크").fill("https://www.instagram.com/reel/REELvideo1/?igsh=x");
await mom.getByText("가져오기", { exact: true }).click();
await mom.getByText("레시피 확인·수정").waitFor({ timeout: 30000 });
await mom.getByTestId("import-note").getByText(/인스타 영상 장면을 보고 정리했어요/).waitFor();
const reelTitle = await mom.getByPlaceholder("요리 이름", { exact: true }).inputValue();
assert.match(reelTitle, /^릴스 연어초밥 \d+장 캡션있음$/, reelTitle);
const reelFrames = Number(/(\d+)장/.exec(reelTitle)[1]);
assert.ok(reelFrames >= 2 && reelFrames <= 12, `릴스 장면 ${reelFrames}장`);
await mom.screenshot({ path: `${shots}/31-import-reel-video.png` });
await mom.getByText("저장", { exact: true }).click();
await mom.getByRole("heading", { name: "재료", exact: true }).waitFor();
await mom.getByLabel("뒤로").click();
rmSync(REEL_FILE, { force: true });
// 영상을 받지 못하면 화면 녹화 안내로
await mom.getByRole("button", { name: "레시피 추가" }).click();
await mom.getByTestId("open-import").click();
await mom.getByLabel("링크").fill("https://www.instagram.com/reel/REELvideo2/");
await mom.getByText("가져오기", { exact: true }).click();
await mom.getByTestId("import-info").getByText("영상을 받아 오지 못했어요").waitFor({ timeout: 15000 });
await mom.getByLabel("뒤로").last().click();

// ---------- 사용자 3: 다른 가족은 못 봄 ----------
const stranger = await newUserTracked("x@test.local", "남");
await stranger.getByText("새 가족 만들기").click();
await stranger.getByPlaceholder("가족 이름 (예: 김씨네)").fill("남의집");
await stranger.getByText("만들기", { exact: true }).click();
await stranger.getByText("아직 레시피가 없어요").waitFor();

console.log("E2E OK");
console.log("console/page errors:", errors.length ? errors : "none");
await browser.close();
if (errors.length) process.exit(1);
