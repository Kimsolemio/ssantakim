import { useEffect, useState } from "react";
import { localDate } from "@cook/shared";

/** 오늘 날짜. 앱을 켜 둔 채 자정을 넘기거나 다음 날 다시 열어도 "오늘"·D-day 가 어제에 머물지 않게 바뀐다 */
export function useDay(): string {
  const [day, setDay] = useState(() => localDate());
  useEffect(() => {
    const check = () => setDay(localDate());
    const t = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", check); window.removeEventListener("focus", check); };
  }, []);
  return day;
}
