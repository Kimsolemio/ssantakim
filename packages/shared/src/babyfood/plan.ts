/**
 * 한 주 이유식 짜기. AI도 어른 레시피도 쓰지 않고, 이유식 표(recipes.ts)의 레시피만 쓴다 (고기미음 둘은 같은 자료를 합친 것).
 *
 * 지키는 것과 근거 (2026-12 확인)
 * - 부모가 "시작"을 누른 날부터만 짠다. 만 4개월 전에는 짜지 않는다: 질병관리청(보통 약 6개월, 준비 신호를 보고), CDC(4개월 전은 권하지 않음)
 * - 새 재료는 한 번에 한 가지, 지켜보는 동안 다른 새 재료를 넣지 않는다: 질병관리청("한 번에 한 가지씩, 며칠"), CDC·미국소아과학회(3~5일)
 *   앱은 첫 달 7일, 그 뒤 3일(조개 5일)로 둔다 (watchDays)
 * - 개월 수, 알레르기, 이상 반응, 간·당·날것은 logic.ts 의 판정을 그대로 쓴다 (꿀은 돌 전 금지: 질병관리청, CDC)
 * - 만 6개월이 지나면 철분이 든 고기를 먼저 고르고(MEAT_GRUELS), 그 주에 고기가 없으면 화면에서 알린다: 질병관리청·미국소아과학회(철분이 든 식품)
 * - 단계는 부모가 고른다. 앱이 저절로 넘기지 않는다
 */
import { addDays } from "../keys";
import { sameFood } from "../matching";
import type { FridgeItem } from "../schemas";
import { babyContext, babyFoodById, babyRecipeReady, checkBabyRecipe, daysBetween, findBabyFood, watchDays } from "./logic";
import type { StageId } from "./guide";
import type { BabyProfile } from "./profile";
import { BABY_RECIPES, MEAT_GRUELS, type BabyRecipe, type BabyRecipeKind } from "./recipes";

/** 지금 단계 것을 먼저, 없으면 더 어린 단계 것 (재료가 하나씩인 것은 대개 앞 단계에 있다) */
const KINDS: Record<StageId, BabyRecipeKind[]> = { early: ["early"], mid: ["mid", "early"], late: ["late", "mid", "early"], done: ["done", "late", "mid", "early"] };
export const STAGE_FROM: Record<StageId, number> = { early: 4, mid: 7, late: 10, done: 13 };
/** 하루 몇 번 (질병관리청 국가건강정보포털: 시작기 1회, 7~8개월 1~2회, 9~11개월 2~3회, 12개월부터 3끼) */
export function babyMealsPerDay(stage: StageId, months: number): string {
  if (stage === "early") return "하루 1번";
  return months < 9 ? "하루 1~2번" : months < 12 ? "하루 2~3번" : "하루 3번";
}
const RECIPES = [...BABY_RECIPES, ...MEAT_GRUELS];
const IRON = ["beef", "chicken_breast"];
const HOME = new Set(["rice", "glutinous_rice", "water", "formula", "breast_milk"]);

export const babyRecipeById = (id: string | undefined): BabyRecipe | undefined => (id ? RECIPES.find((r) => r.id === id) : undefined);
/** 지금 단계 (부모가 고른 것, 안 골랐으면 초기) */
export const babyStage = (p: BabyProfile): StageId => p.stage ?? "early";

export type BabyDay = {
  date: string;
  recipe: BabyRecipe;
  /** 이날 처음 먹이는 재료 */
  fresh: { id: string; name: string; allergen: boolean } | null;
  /** 지켜보는 중인 재료와 며칠째인지 */
  watch: { id: string; name: string; day: number; of: number } | null;
  /** 다른 것으로 바꿀 수 있는가 */
  swappable: boolean;
};
type Watch = { id: string; from: string; of: number };
type State = { ok: Set<string>; watch: Watch | null; unresolved: string | null };

/** 이유식을 짤 수 있는 첫날. 시작을 누르기 전이거나 만 4개월 전이면 null */
export function babyPlanFrom(p: BabyProfile, today: string): string | null {
  if (!p.startedAt) return null;
  const from = p.startedAt > today ? p.startedAt : today;
  return babyContext(p, from).months >= STAGE_FROM.early ? from : null;
}

function begin(p: BabyProfile, today: string): State {
  const ok = new Set(Object.entries(p.tried).filter(([, t]) => t.result === "ok").map(([id]) => id));
  const watching = Object.entries(p.tried).filter(([, t]) => t.result === "watching").sort((a, b) => b[1].firstAt.localeCompare(a[1].firstAt));
  const [id, t] = watching[0] ?? [];
  // 여러 가지를 한꺼번에 지켜보는 중이면 가장 늦게 시작한 것이 끝날 때까지 기다린다. 나머지도 아직 괜찮다고 보지 않는다
  if (!id || !t) return { ok, watch: null, unresolved: null };
  const of = watchDays(babyFoodById(id) ?? null, p.startedAt, t.firstAt);
  // 지켜볼 날이 다 지났는데 "괜찮았어요"를 아직 안 눌렀으면 오늘은 새 재료를 시작하지 않는다
  return { ok, watch: { id, from: t.firstAt, of }, unresolved: daysBetween(t.firstAt, today) >= of ? id : null };
}
/** 그날이 되었을 때: 지켜보는 날이 지났으면 괜찮았다고 보고 넘어간다 (오늘 이미 지난 것은 표시를 기다린다) */
function advance(s: State, date: string, today: string): State {
  if (!s.watch || daysBetween(s.watch.from, date) < s.watch.of) return s;
  if (s.unresolved && date <= today) return s;
  return { ok: new Set([...s.ok, s.watch.id]), watch: null, unresolved: null };
}

/** 받침에 따라 은/는 */
const topic = (w: string) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return `${w}${c >= 0 && c < 11172 && c % 28 ? "은" : "는"}`; };

type Judge = { ok: true; fresh: string | null } | { ok: false; why: string };
/** 이 레시피를 그날 줘도 되는가 */
function judge(r: BabyRecipe, date: string, p: BabyProfile, s: State): Judge {
  const ctx = { ...babyContext(p, date), ok: [...s.ok] };
  const c = checkBabyRecipe(r, ctx);
  if (c.blockers[0]) return { ok: false, why: `${c.blockers[0].name}: ${c.blockers[0].verdict.label}` };
  if (!babyRecipeReady(c, ctx.months)) return { ok: false, why: `${c.from}개월부터 먹여요` };
  if (c.limit[0]) return { ok: false, why: `${c.limit[0].name}: ${c.limit[0].verdict.label}` };
  if (c.unknown[0]) return { ok: false, why: `${c.unknown[0]}: 이유식 자료에 없는 재료` };
  const fresh = c.fresh.filter((f) => f.id !== s.watch?.id);
  if (fresh.length === 0) return { ok: true, fresh: null };
  if (s.watch) return { ok: false, why: `${babyFoodById(s.watch.id)?.name ?? "다른 재료"} 지켜보는 중이에요. ${topic(fresh[0].name)} 그다음에` };
  if (fresh.length > 1) return { ok: false, why: `처음 먹이는 재료가 ${fresh.length}가지예요 (${fresh.map((f) => f.name).join(", ")})` };
  // 첫 이유식은 쌀미음: 쌀을 먹어 보기 전에 다른 재료부터 시작하지 않는다
  if (!s.ok.has("rice") && fresh[0].id !== "rice") return { ok: false, why: "쌀미음을 먼저 먹여요" };
  return { ok: true, fresh: fresh[0].id };
}
function start(s: State, id: string, date: string, p: BabyProfile): State {
  return { ...s, watch: { id, from: date, of: watchDays(babyFoodById(id) ?? null, p.startedAt, date) }, unresolved: null };
}
const hasIron = (r: BabyRecipe) => r.ingredients.some((i) => !i.strained && IRON.includes(findBabyFood(i.name)?.id ?? ""));
const has = (r: BabyRecipe, id: string, p: BabyProfile, date: string) => checkBabyRecipe(r, { ...babyContext(p, date), ok: [] }).fresh.some((f) => f.id === id);

type FridgeLike = Pick<FridgeItem, "name" | "key">;
export type BabyWeekOptions = {
  today: string;
  fridge?: readonly FridgeLike[];
  /** 짤 날짜들보다 앞에 이미 정해 둔 이유식 */
  planned?: { date: string; babyId?: string }[];
  /** 날짜 → "다른 걸로"를 누른 레시피 id */
  rejected?: Record<string, readonly string[]>;
};

/** 날짜 순서대로 하루 하나씩 고른다. 줄 수 있는 것이 없는 날은 빠진다 */
export function draftBabyWeek(p: BabyProfile, dates: string[], o: BabyWeekOptions): BabyDay[] {
  const first = babyPlanFrom(p, o.today);
  if (!first) return [];
  const kinds = KINDS[babyStage(p)];
  const pool = RECIPES.filter((r) => kinds.includes(r.kind));
  const planned = new Map((o.planned ?? []).filter((x) => x.date >= first).map((x) => [x.date, babyRecipeById(x.babyId)]));
  const want = new Set(dates.filter((d) => d >= first && !planned.has(d)));
  const all = [...want, ...planned.keys()].sort();
  if (!all.length) return [];
  const inFridge = (r: BabyRecipe) => r.ingredients.filter((i) => (o.fridge ?? []).some((f) => sameFood(i, f))).length;
  const out: BabyDay[] = [];
  const last = new Map<string, number>(); // 레시피 → 마지막으로 준 날의 순번
  let s = begin(p, o.today);
  let meat = -1; // 마지막으로 고기가 든 날의 순번
  for (const [n, date] of all.entries()) {
    s = advance(s, date, o.today);
    if (!want.has(date)) {
      const r = planned.get(date);
      const j = r && judge(r, date, p, s);
      if (r && j?.ok) { if (j.fresh) s = start(s, j.fresh, date, p); last.set(r.id, n); if (hasIron(r)) meat = n; }
      continue;
    }
    const months = babyContext(p, date).months;
    const needIron = months >= 6 && !IRON.some((x) => s.ok.has(x)) && !(s.watch && IRON.includes(s.watch.id));
    const options = pool.flatMap((r) => {
      const j = judge(r, date, p, s);
      if (!j.ok) return [];
      let score = inFridge(r) * 6 - (kinds.indexOf(r.kind) * 12);
      if (s.watch) score += has(r, s.watch.id, p, date) ? 60 : 0; // 지켜보는 재료는 그동안 계속 먹인다
      else if (j.fresh) {
        const f = babyFoodById(j.fresh)!;
        // 새 재료 시작: 철분이 먼저, 그다음 알레르기를 잘 일으키지 않는 채소, 이른 개월 수부터
        score += 40 + (needIron && IRON.includes(f.id) ? 80 : 0) - f.allergens.length * 10 - f.from * 2 + (f.group === "채소류" ? 8 : 0) + (HOME.has(f.id) ? 10 : 0);
      }
      if (months >= 6 && !j.fresh && n - meat >= 3 && hasIron(r)) score += 45; // 6개월부터는 이미 괜찮았던 고기를 사흘에 한 번은
      const gap = last.has(r.id) ? n - last.get(r.id)! : 99;
      score -= gap === 1 ? 40 : gap === 2 ? 25 : gap <= 4 ? 15 : gap <= 7 ? 8 : 0;
      return [{ r, fresh: j.fresh, score }];
    }).sort((a, b) => b.score - a.score || RECIPES.indexOf(a.r) - RECIPES.indexOf(b.r));
    // 지켜보는 재료가 든 것이 있으면 그 안에서만 고른다
    const watching = s.watch ? options.filter((x) => has(x.r, s.watch!.id, p, date)) : [];
    // 6개월부터는 새 재료를 지켜보는 동안에도 이미 괜찮았던 고기를 사흘에 한 번은 넣는다 (새 재료를 시작한 날과 다음 날은 그대로)
    const meaty = months >= 6 && n - meat >= 3 && s.watch && daysBetween(s.watch.from, date) >= 2 ? options.filter((x) => hasIron(x.r)) : [];
    const list = meaty.length ? meaty : watching.length ? watching : options;
    const no = new Set(o.rejected?.[date] ?? []);
    const pick = list.find((x) => !no.has(x.r.id)) ?? list[0];
    if (!pick) continue;
    if (pick.fresh) s = start(s, pick.fresh, date, p);
    last.set(pick.r.id, n);
    if (hasIron(pick.r)) meat = n;
    out.push({ date, recipe: pick.r, ...tell(pick.fresh, s, date), swappable: list.length > 1 });
  }
  return out;
}
function tell(fresh: string | null, s: State, date: string): Pick<BabyDay, "fresh" | "watch"> {
  const f = fresh ? babyFoodById(fresh) : undefined;
  const w = s.watch;
  return {
    fresh: f ? { id: f.id, name: f.name, allergen: f.allergens.length > 0 } : null,
    watch: w ? { id: w.id, name: babyFoodById(w.id)?.name ?? w.id, day: Math.min(w.of, daysBetween(w.from, date) + 1), of: w.of } : null,
  };
}

export type BabyPlanNote = Pick<BabyDay, "fresh" | "watch"> & { /** 지금 기준으로 주면 안 되는 이유 */ stop: string | null };
/**
 * 저장해 둔 이유식을 오늘 기준으로 다시 본다. 짠 뒤에 알레르기나 이상 반응을 적었거나, 먹인 기록이 없어 순서가 밀렸으면 이유를 돌려준다.
 * 지난 날은 보지 않는다
 */
export function reviewBabyWeek(p: BabyProfile, entries: { date: string; babyId?: string }[], today: string): Map<string, BabyPlanNote> {
  const out = new Map<string, BabyPlanNote>();
  const first = babyPlanFrom(p, today);
  let s = begin(p, today);
  for (const e of [...entries].filter((x) => x.date >= today).sort((a, b) => a.date.localeCompare(b.date))) {
    const none = { fresh: null, watch: null };
    if (!first || e.date < first) { out.set(e.date, { ...none, stop: p.startedAt ? "아직 시작할 때가 아니에요" : "이유식을 시작하면 보여요" }); continue; }
    s = advance(s, e.date, today);
    const r = babyRecipeById(e.babyId);
    if (!r) { out.set(e.date, { ...none, stop: "이유식 표에 없는 메뉴예요" }); continue; }
    const j = judge(r, e.date, p, s);
    if (!j.ok) { out.set(e.date, { ...none, stop: j.why }); continue; }
    if (j.fresh) s = start(s, j.fresh, e.date, p);
    out.set(e.date, { ...tell(j.fresh, s, e.date), stop: null });
  }
  return out;
}

/** 지켜볼 날이 지났는데 괜찮았는지 아직 표시하지 않은 재료 */
export function babyToConfirm(p: BabyProfile, today: string): string | null {
  const id = begin(p, today).unresolved;
  return id ? babyFoodById(id)?.name ?? null : null;
}
/** 만 6개월이 지났는데 이 메뉴들에 고기가 하나도 없는가 (쌀을 먹어 보기 전이나 고기에 이상 반응이 있던 아기에게는 말하지 않는다) */
export function babyWeekLacksIron(p: BabyProfile, entries: { babyId?: string }[], today: string): boolean {
  const list = entries.flatMap((e) => babyRecipeById(e.babyId) ?? []);
  return !!p.startedAt && list.length > 0 && babyContext(p, today).months >= 6 && p.tried.rice?.result === "ok" && !IRON.some((id) => p.tried[id]?.result === "bad") && !list.some(hasIron);
}
/** 장보기에 넣을 이유식 재료 (쌀·물처럼 늘 있는 것은 뺀다) */
export function babyShoppingRecipe(r: BabyRecipe): Pick<BabyRecipe, "title" | "ingredients"> & { servingsBase: number } {
  return { title: r.title, servingsBase: 1, ingredients: r.ingredients.filter((i) => !i.optional && !/^(?:불린\s*)?(?:쌀|찹쌀)$|밥$|^물$|분유|모유/.test(i.name)) };
}
/** 그 주에 짤 날짜 */
export const babyDates = (start: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(start, i));
