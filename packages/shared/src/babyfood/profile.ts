import { z } from "zod";

const YMD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const TriedFood = z.object({
  name: z.string().max(40),
  /** 처음 먹인 날 */
  firstAt: YMD,
  /** watching: 지켜보는 중, ok: 괜찮았음, bad: 이상 반응이 있었음 */
  result: z.enum(["watching", "ok", "bad"]),
  note: z.string().max(200).optional(),
  /** 이상 반응을 적은 날 (예전 기록에는 없다) */
  badAt: YMD.optional().catch(undefined),
});
export type TriedFood = z.infer<typeof TriedFood>;
/** 결과를 바꾼다. 이상 반응이면 그날을 함께 적어, 며칠 동안 새 재료를 쉬게 한다 */
export function markTried(t: TriedFood, result: TriedFood["result"], today: string): TriedFood {
  const { badAt: _, ...rest } = t;
  return result === "bad" ? { ...rest, result, badAt: today } : { ...rest, result };
}

/**
 * 기록 한 줄이 깨졌다고 아기 정보 전체(알레르기까지)를 잃지 않게 한 줄씩 읽는다.
 * 깨진 줄은 버리되, 이상 반응이 있었다는 기록은 날짜가 이상해도 남긴다
 */
const Tried = z.record(z.string(), z.unknown()).transform((all) => {
  const out: Record<string, TriedFood> = {};
  for (const [id, raw] of Object.entries(all)) {
    const p = TriedFood.safeParse(raw);
    if (p.success) { out[id] = p.data; continue; }
    const o = raw as { name?: unknown; result?: unknown } | null;
    if (o && typeof o === "object" && o.result === "bad") out[id] = { name: typeof o.name === "string" ? o.name.slice(0, 40) : id, firstAt: "2000-01-01", result: "bad" };
  }
  return out;
});

export const BabyProfile = z.object({
  name: z.string().max(20).catch("").default(""),
  birth: YMD,
  /** 이유식을 시작한 날 (아직이면 null) */
  startedAt: YMD.nullable().catch(null).default(null),
  /** 지금 하는 단계. 앱이 저절로 넘기지 않고 부모가 고른다 (없으면 초기부터) */
  stage: z.enum(["early", "mid", "late", "done"]).nullable().catch(null).default(null),
  allergies: z.array(z.unknown()).transform((a) => a.filter((x): x is string => typeof x === "string")).default([]),
  /** 재료 id → 기록 */
  tried: Tried.default({}),
});
export type BabyProfile = z.infer<typeof BabyProfile>;

/** AI 서버로 보내는 것: 이름·생일은 보내지 않는다 */
export const BabyContext = z.object({
  months: z.number().int().min(0).max(60),
  allergies: z.array(z.string().max(20)).max(20).default([]),
  /** 먹어 보고 괜찮았던 재료 id */
  ok: z.array(z.string().max(40)).max(250).default([]),
  /** 반응이 있었던 재료 id */
  bad: z.array(z.string().max(40)).max(50).default([]),
});
export type BabyContext = z.infer<typeof BabyContext>;
