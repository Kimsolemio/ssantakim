import { Baby, ChevronRight } from "lucide-react";
import { amountOf } from "@cook/shared";
import { useNav } from "../../lib/nav";
import { useBaby } from "./useBaby";

/** "뭐 먹지" 탭의 이유식 입구. 세팅 전에는 아이와 먹는 가족에게만 보인다 */
export function BabyCard({ invite }: { invite: boolean }) {
  const { baby, months, stage } = useBaby();
  const { openBaby } = useNav();
  if (!baby && !invite) return null;
  const watching = baby ? Object.values(baby.tried).filter((t) => t.result === "watching") : [];
  const sub = !baby ? "개월 수에 맞는 재료와 레시피를 냉장고와 맞춰 봐요"
    : watching.length ? `${watching.map((t) => t.name).join(", ")} 지켜보는 중`
      : amountOf(months)?.meals ?? (months < 4 ? "4개월부터 시작해요" : "유아식 국과 밥");
  return (
    <button type="button" data-testid="baby-card" onClick={() => openBaby("today")} className="mx-5 mt-4 flex w-[calc(100%-40px)] items-center gap-3 rounded-card bg-surface p-4 text-left transition-colors active:bg-surface-2">
      <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-soft text-accent"><Baby size={22} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-headline text-ink">{baby ? `${baby.name ? `${baby.name} ` : ""}이유식 · ${months}개월${stage ? ` ${stage.label}` : ""}` : "이유식 세팅"}</span>
        <span className="mt-0.5 block truncate text-caption text-ink-3">{sub}</span>
      </span>
      <ChevronRight size={20} aria-hidden className="shrink-0 text-ink-3" />
    </button>
  );
}
