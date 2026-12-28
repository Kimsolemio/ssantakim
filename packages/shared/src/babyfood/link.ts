/**
 * 아이하루 ↔ 요리조리 맞추기 코드. 두 앱은 로그인·서버가 달라서, 지금은 코드 한 줄을 복사해 붙여 넣어 맞춘다.
 * (아이폰 홈 화면 앱끼리는 링크로 서로 열리지 않아 붙여넣기가 가장 확실하다)
 * 이름은 넣지 않는다. 태어난 날·시작일·알레르기·재료별 결과만 들어간다.
 */
import { localDate } from "../keys";
import { ALLERGENS } from "./foods";
import { babyFoodById } from "./logic";
import type { BabyProfile, TriedFood } from "./profile";

const HEAD = "EUS1.";
const YMD = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** 달력에 있는 날이고 오늘보다 뒤가 아닌가 (2월 31일, 내년 생일은 받지 않는다) */
const realDay = (s: unknown, today: string): s is string => {
  if (typeof s !== "string" || !YMD.test(s) || s > today) return false;
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;
};
const isAllergen = (a: unknown): a is string => typeof a === "string" && Object.hasOwn(ALLERGENS, a);
const SHORT = { ok: "o", bad: "x", watching: "w" } as const;
const LONG: Record<string, TriedFood["result"]> = { o: "ok", x: "bad", w: "watching" };
export type BabyLink = Pick<BabyProfile, "birth" | "startedAt" | "allergies" | "tried">;

const enc = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const dec = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));

export function encodeBabyLink(p: BabyLink): string {
  const tried = Object.entries(p.tried).filter(([id]) => babyFoodById(id)).map(([id, t]) => `${id}~${t.firstAt}~${SHORT[t.result]}`);
  return HEAD + enc(JSON.stringify([p.birth, p.startedAt ?? "", p.allergies.filter(isAllergen), tried]));
}

/** 붙여 넣은 글에서 코드를 찾아 읽는다. 코드가 아니거나 깨졌으면 null */
export function decodeBabyLink(text: string, today = localDate()): BabyLink | null {
  const m = /EUS1\.([A-Za-z0-9_-]{20,20000})/.exec(text);
  if (!m) return null;
  try {
    const [birth, startedAt, allergies, tried] = JSON.parse(dec(m[1])) as [unknown, unknown, unknown, unknown];
    if (!realDay(birth, today) || !Array.isArray(allergies) || !Array.isArray(tried)) return null;
    const out: BabyLink = { birth, startedAt: realDay(startedAt, today) ? startedAt : null, allergies: allergies.filter(isAllergen), tried: {} };
    for (const row of tried.slice(0, 250)) {
      const [id, firstAt, r] = String(row).split("~");
      const food = babyFoodById(id);
      if (food && realDay(firstAt, today) && Object.hasOwn(LONG, r ?? "")) out.tried[id] = { name: food.name, firstAt, result: LONG[r] };
    }
    return out;
  } catch { return null; }
}

/**
 * 두 앱의 기록을 합친다. 안전한 쪽으로: 이상 반응은 어느 한쪽에만 있어도 남기고, 알레르기는 모두 모은다.
 * 처음 먹인 날은 빠른 쪽, 결과는 괜찮았음이 지켜보는 중보다 앞선다.
 * 코드에는 반응이 있던 날이 없어서, 여기서 처음 알게 된 이상 반응은 가져온 날의 것으로 본다 (그날부터 새 재료를 며칠 쉰다)
 */
export function mergeBabyLink(cur: BabyProfile | null, inc: BabyLink, today = localDate()): BabyProfile {
  const rank = { watching: 0, ok: 1, bad: 2 } as const;
  const tried: BabyProfile["tried"] = { ...(cur?.tried ?? {}) };
  for (const [id, t] of Object.entries(inc.tried)) {
    const c = tried[id];
    tried[id] = !c ? t : { ...c, firstAt: c.firstAt < t.firstAt ? c.firstAt : t.firstAt, result: rank[t.result] > rank[c.result] ? t.result : c.result };
    if (t.result === "bad" && c?.result !== "bad") tried[id] = { ...tried[id], badAt: today };
  }
  const starts = [cur?.startedAt, inc.startedAt].filter((x): x is string => !!x).sort();
  return { name: cur?.name ?? "", birth: cur?.birth ?? inc.birth, startedAt: starts[0] ?? null, stage: cur?.stage ?? null, allergies: [...new Set([...(cur?.allergies ?? []), ...inc.allergies])], tried };
}
