import { useMemo } from "react";
import { babyContext, babyMonths, stageOf, type BabyContext, type BabyProfile, type Stage } from "@cook/shared";
import { useDay } from "../../lib/day";
import { useFamily } from "../../lib/family";

/** 가족에 적어 둔 아기 정보와 오늘 기준 개월 수 */
export function useBaby(): { baby: BabyProfile | null; today: string; months: number; ctx: BabyContext | null; stage: Stage | null } {
  const { family } = useFamily();
  const baby = family?.profile.baby ?? null;
  const today = useDay();
  return useMemo(() => {
    if (!baby) return { baby: null, today, months: 0, ctx: null, stage: null };
    const months = babyMonths(baby.birth, today);
    return { baby, today, months, ctx: babyContext(baby, today), stage: stageOf(months) };
  }, [baby, today]);
}
