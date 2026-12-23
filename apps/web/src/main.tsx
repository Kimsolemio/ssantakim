import React from "react";
import ReactDOM from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
// 한글 글꼴: 필요한 글자 묶음만 내려받는 Pretendard (앱에 함께 담아 오프라인에서도 같은 글꼴)
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./index.css";
import { captureShareFromLocation } from "./lib/share";
import { suggesting } from "./features/today/suggestStore";

captureShareFromLocation();

// 체험판은 링크로 여는 페이지라 확인 창(confirm)이 뜨지 않는다 → 묻는 곳은 '예'로 진행
if (import.meta.env.VITE_DEMO === "1") window.confirm = () => true;

/** 지금 새로 고치면 잃는 것이 있는가: 요리 중(타이머), 열어 둔 화면·시트, 쓰던 글, 돌고 있는 AI */
const inUse = () =>
  suggesting() || !!document.querySelector("[data-cooking],[data-sheet],[data-fullscreen],[data-ai-busy]")
  || [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea")].some((el) => el === document.activeElement || el.value.trim() !== "");
/** 새 버전이 준비됐다: 쓰는 중이면, 앱을 내려놓았을 때(화면에 안 보일 때) 새로 고친다. 보고 있는 화면이 갑자기 바뀌지 않게 */
let waiting: ReturnType<typeof setInterval> | undefined;
function reloadWhenIdle() {
  if (!inUse()) { location.reload(); return; }
  if (waiting) return;
  const tryNow = () => { if (document.visibilityState === "hidden" && !inUse()) { clearInterval(waiting); location.reload(); } };
  waiting = setInterval(tryNow, 3000);
  document.addEventListener("visibilitychange", tryNow);
}

// 홈 화면 앱은 다시 열어도 새로 고침되지 않을 때가 많아, 10분 넘게 떠나 있다가 돌아오면 새 버전을 확인한다.
registerSW({
  immediate: true,
  onNeedReload: reloadWhenIdle,
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      if (!hiddenAt || Date.now() - hiddenAt < 10 * 60_000 || !navigator.onLine) return;
      void reg.update().catch(() => {});
    });
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
