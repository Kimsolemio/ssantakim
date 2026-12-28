import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, guessFood, localDate, weekStart } from "@cook/shared";
import { IconButton } from "../../components/ui/IconButton";
import { FoodThumb, IconThumb } from "../../components/ui/FoodThumb";
import { recipeEmoji } from "../recipes/recipeLook";
import type { RecipeDoc } from "../recipes/useRecipes";

export const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
export const dateParts = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return { m, d, w: new Date(y, m - 1, d).getDay() }; };
/** "수요일" */
export const weekdayName = (iso: string) => `${WEEK[dateParts(iso).w]}요일`;
/** "오늘" / "내일" / "수요일" */
export function dayWord(iso: string, today = localDate()): string {
  if (iso === today) return "오늘";
  if (iso === addDays(today, 1)) return "내일";
  return weekdayName(iso);
}
/** "10월 12일 – 18일" / "10월 26일 – 11월 1일" */
export function rangeLabel(start: string) {
  const a = dateParts(start), b = dateParts(addDays(start, 6));
  return a.m === b.m ? `${a.m}월 ${a.d}일 – ${b.d}일` : `${a.m}월 ${a.d}일 – ${b.m}월 ${b.d}일`;
}
/** 처음 보여 줄 주: 일요일에는 끝나 가는 이번 주 대신 다음 주 (일요일 저녁에 다음 주 식단을 짠다) */
export function defaultPlanWeek(today = localDate()): string {
  const start = weekStart(today);
  return dateParts(today).w === 0 ? addDays(start, 7) : start;
}
/** "이번 주" / "다음 주" / "지난주" / "2주 뒤" */
function weekWord(start: string, thisWeek: string): string {
  const n = Math.round((Date.parse(start) - Date.parse(thisWeek)) / (7 * 86_400_000));
  return n === 0 ? "이번 주" : n === 1 ? "다음 주" : n === -1 ? "지난주" : n > 0 ? `${n}주 뒤` : `${-n}주 전`;
}

/** 음식 그림 (그림을 모르면 이름 첫 글자) */
export function MealThumb({ emoji, title }: { emoji?: string | null; title: string }) {
  return emoji ? <FoodThumb emoji={emoji} /> : <IconThumb><span className="text-callout font-semibold">{[...title.trim()][0] ?? "?"}</span></IconThumb>;
}
/** 레시피가 없는 메뉴: 이름과 재료에서 아는 음식의 그림 */
export function nameEmoji(names: readonly string[]): string | null {
  for (const n of names) { const g = guessFood(n); if (g.category !== "기타") return g.emoji; }
  return null;
}
export const EntryThumb = ({ recipe, title, needs }: { recipe?: RecipeDoc; title: string; needs?: readonly string[] }) => <MealThumb emoji={recipe ? recipeEmoji(recipe) : needs ? nameEmoji([title, ...needs]) : null} title={title} />;

/** 주 넘기기 */
export function WeekNav({ start, today, onChange }: { start: string; today: string; onChange: (s: string) => void }) {
  const thisWeek = weekStart(today);
  return (
    <div className="flex items-center justify-between px-2 pb-2 pt-1">
      <IconButton aria-label="지난주" onClick={() => onChange(addDays(start, -7))}><ChevronLeft size={24} /></IconButton>
      <div className="text-center">
        <p className="text-headline text-ink tabular-nums" data-testid="plan-range" aria-live="polite">{rangeLabel(start)}</p>
        {start !== thisWeek
          ? <button type="button" onClick={() => onChange(thisWeek)} className="h-8 px-2 text-caption font-semibold text-accent active:opacity-60">{weekWord(start, thisWeek)} · 이번 주로</button>
          : <p className="h-8 text-caption leading-8 text-ink-3">이번 주</p>}
      </div>
      <IconButton aria-label="다음 주" onClick={() => onChange(addDays(start, 7))}><ChevronRight size={24} /></IconButton>
    </div>
  );
}

/** 한 주 목록의 하루: 왼쪽에 요일·날짜, 오른쪽에 그날 음식 */
export function DayRow({ date, today, children }: { date: string; today: string; children: ReactNode }) {
  const { d, w } = dateParts(date);
  const now = date === today, past = date < today;
  return (
    <li data-testid="plan-day" data-date={date} aria-label={`${weekdayName(date)} ${d}일${now ? " 오늘" : ""}`}
      className={`flex min-h-16 items-stretch border-line not-first:border-t ${now ? "bg-accent-soft" : ""}`}>
      <div aria-hidden className="flex w-14 shrink-0 flex-col items-center justify-center text-center">
        <span className={`text-headline ${now ? "text-accent-strong" : past ? "text-ink-3" : "text-ink"}`}>{WEEK[w]}</span>
        <span className="text-caption text-ink-3 tabular-nums">{d}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center">{children}</div>
    </li>
  );
}
/** 하루 안의 음식 한 줄 */
export function MealButton({ thumb, title, sub, tone = "plain", past, right, ...rest }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "title"> & {
  thumb: ReactNode; title: string; sub?: ReactNode; tone?: "plain" | "danger"; past?: boolean; right?: ReactNode;
}) {
  return (
    <button type="button" className="flex min-h-16 w-full items-center gap-3 py-2 pr-4 text-left transition-colors active:bg-surface-2" {...rest}>
      {thumb}
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-body ${past ? "text-ink-3" : "font-semibold text-ink"}`}>{title}</span>
        {sub && <span className={`mt-0.5 block text-caption tabular-nums ${tone === "danger" ? "font-semibold text-danger" : "truncate text-ink-3"}`}>{sub}</span>}
      </span>
      {right ?? <ChevronRight size={20} aria-hidden className="shrink-0 text-ink-3" />}
    </button>
  );
}
