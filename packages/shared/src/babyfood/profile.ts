import { z } from "zod";

const YMD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const TriedFood = z.object({
  name: z.string().max(40),
  /** 처음 먹인 날 */
  firstAt: YMD,
  /** watching: 지켜보는 중, ok: 괜찮았음, bad: 이상 반응이 있었음 */
  result: z.enum(["watching", "ok", "bad"]),
  note: z.string().max(200).optional(),
});
export type TriedFood = z.infer<typeof TriedFood>;

export const BabyProfile = z.object({
  name: z.string().max(20).default(""),
  birth: YMD,
  /** 이유식을 시작한 날 (아직이면 null) */
  startedAt: YMD.nullable().default(null),
  allergies: z.array(z.string()).default([]),
  /** 재료 id → 기록 */
  tried: z.record(z.string(), TriedFood).default({}),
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
