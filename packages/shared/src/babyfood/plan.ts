/**
 * 한 주 이유식 짜기. AI도 어른 레시피도 쓰지 않고, 이유식 표(recipes.ts)의 레시피만 쓴다 (고기미음 둘은 같은 자료를 합친 것).
 *
 * 지키는 것과 근거 (2026-12 확인)
 * - 부모가 "시작"을 누른 날부터만 짠다. 만 4개월 전에는 짜지 않는다: 질병관리청(보통 약 6개월, 준비 신호를 보고), CDC(4개월 전은 권하지 않음)
 * - 새 재료는 한 번에 한 가지, 지켜보는 동안 다른 새 재료를 넣지 않는다: 질병관리청("한 번에 한 가지씩, 며칠"), CDC·미국소아과학회(3~5일)
 *   앱은 첫 달 7일, 그 뒤 3일(조개 5일)로 두고, 만 6개월이 지났으면 첫 달이어도 3일로 둔다 (watchDays)
 * - 개월 수, 알레르기, 이상 반응, 간·당·날것은 logic.ts 의 판정을 그대로 쓴다 (꿀은 돌 전 금지: 질병관리청, CDC)
 * - 만 6개월이 지나면 쌀 다음에 고기를 먼저 시작하고, 괜찮았던 고기를 날마다 넣는다. 고기가 없는 메뉴에는 고기 10g을 곁들인다(withMeat).
 *   근거: WHO 6~23개월 보충식 지침 권고 4a(고기·생선·달걀을 매일), HealthLinkBC(철분이 든 음식 하루 2번 이상), 질병관리청(살코기·달걀노른자를 규칙적으로)
 * - 빼도 되는(선택) 재료라도 알레르기·이상 반응이 있거나 아직 이르면 그 메뉴는 짜지 않는다 (만드는 법에 그 재료가 그대로 적혀 있다)
 * - 이상 반응을 적으면 닷새 동안 새 재료를 시작하지 않고, 그 재료와 같은 알레르기 성분이거나 같은 갈래(고기·생선·조개·콩견과)인 새 재료는 앱이 먼저 권하지 않는다
 * - 단계는 부모가 고른다. 앱이 저절로 넘기지 않는다
 */
import { addDays } from "../keys";
import { sameFood } from "../matching";
import type { FridgeItem } from "../schemas";
import type { BabyFood } from "./foods";
import { babyContext, babyFoodById, babyRecipeReady, checkBabyRecipe, daysBetween, findBabyFood, watchSpan } from "./logic";
import type { StageId } from "./guide";
import type { BabyContext, BabyProfile } from "./profile";
import { BABY_RECIPES, MEAT_GRUELS, type BabyRecipe, type BabyRecipeKind } from "./recipes";

/** 지금 단계 것을 먼저, 없으면 앞 단계 것. 후기부터는 미음으로 돌아가지 않는다 (9개월을 넘겨 덩어리진 음식을 미루지 않는다: 토론토 공중보건 안내) */
const KINDS: Record<StageId, BabyRecipeKind[]> = { early: ["early"], mid: ["mid", "early"], late: ["late", "mid"], done: ["done", "late", "mid"] };
export const STAGE_FROM: Record<StageId, number> = { early: 4, mid: 7, late: 10, done: 13 };
/** 하루 몇 번 (질병관리청 국가건강정보포털: 시작기 1회, 7~8개월 1~2회, 9~11개월 2~3회, 12개월부터 3끼) */
export function babyMealsPerDay(stage: StageId, months: number): string {
  if (stage === "early") return "하루 1번";
  return months < 9 ? "하루 1~2번" : months < 12 ? "하루 2~3번" : "하루 3번";
}
const RECIPES = [...BABY_RECIPES, ...MEAT_GRUELS];
const IRON = ["beef", "chicken_breast"];
const HOME = new Set(["rice", "glutinous_rice", "water", "formula", "breast_milk"]);

/** 고기가 없는 메뉴에 이미 괜찮았던 고기를 곁들인 것. id 는 "potato-gruel+beef" */
const MEAT: Record<string, { name: string; from: BabyRecipe; prep: string }> = Object.fromEntries(MEAT_GRUELS.map((r) => {
  const i = r.ingredients.find((x) => IRON.includes(findBabyFood(x.name)?.id ?? ""))!;
  return [findBabyFood(i.name)!.id, { name: r.title.replace("미음", ""), from: r, prep: r.steps[1] }];
}));
function withMeat(r: BabyRecipe, meat: string): BabyRecipe | undefined {
  const m = MEAT[meat];
  if (!m) return undefined;
  // 후기·완료기에는 으깨지 않는다 (손질표: 후기 3mm, 완료기 5mm)
  const big = r.kind === "late" ? "3mm로 다져요" : r.kind === "done" ? "5mm로 썰어요" : null;
  const found = m.from.ingredients.find((x) => findBabyFood(x.name)?.id === meat)!;
  const add = big ? { ...found, name: found.name.replace(/^간 /, "") } : found;
  const dish = /(미음|죽|밥)$/.exec(r.title)?.[1] ?? "죽";
  return {
    ...r, id: `${r.id}+${meat}`, title: `${m.name} ${r.title}`, ingredients: [...r.ingredients, add],
    steps: [...r.steps, big ? `${topic(add.name)} 기름기 없는 살코기로, 끓는 물에 속까지 익혀 ${big}.` : m.prep,
      dish === "밥" ? `다 된 밥에 ${m.name}를 섞고, 고기가 속까지 익도록 뚜껑을 덮고 한 번 더 익혀요.` : `다 된 ${dish}에 ${big ? "" : "으깬 "}${m.name}를 넣고, 고기가 속까지 익도록 한 번 더 푹 끓여요.`],
    tip: [`${m.name}는 먼저 따로 먹여 보고 괜찮았을 때 곁들여요. 철분을 채우려고 넣었어요.`, r.tip].filter(Boolean).join(" "),
  };
}
export function babyRecipeById(id: string | undefined): BabyRecipe | undefined {
  if (!id) return undefined;
  const [base, meat] = id.split("+");
  const r = RECIPES.find((x) => x.id === base);
  return r && meat ? withMeat(r, meat) : r;
}
/** 보여 줄 때: 후기·완료기에 먹여 본 재료가 적어 미음 레시피를 쓰는 날은 되직하게 만들라고 덧붙인다 */
export function forStage(r: BabyRecipe, stage: StageId): BabyRecipe {
  if (r.kind !== "early" || (stage !== "late" && stage !== "done")) return r;
  const steps = r.steps.map((s) => s.replace("분쇄기에 곱게 갈", "분쇄기에 살짝만 갈").replace("푹 끓인 뒤 고운체에 걸러요.", "푹 끓여요. 체에는 거르지 않아요.").replace(/^고운체에 걸러요\.$/, "체에는 거르지 않아요.").replace("고운체에 내려요.", "잘게 으깨요."));
  // 쌀미음의 팁은 첫 이유식의 묽기라 되직하게 만들라는 말과 어긋난다
  return { ...r, steps, tip: ["지금 단계에는 체에 거르지 말고, 쌀알과 건더기를 조금 남겨 되직하게 만들어요.", baseId(r) === "rice-gruel" ? undefined : r.tip].filter(Boolean).join(" ") };
}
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
type State = { ok: Set<string>; watch: Watch | null; unresolved: string | null; /** 이상 반응 뒤 새 재료를 쉬는 마지막 날의 다음 날 */ quiet: { until: string; name: string } | null; bad: BabyFood[] };
/** 이상 반응 뒤 새 재료를 쉬는 날 수 (새 재료 간격 3~5일의 긴 쪽) */
const QUIET_DAYS = 5;
const KIN_GROUPS: BabyFood["group"][] = ["육류", "생선류", "조개류", "콩·견과류"];
/** 반응이 있던 재료와 가까운 재료인가 */
const kin = (bad: BabyFood, f: BabyFood) => bad.allergens.some((a) => f.allergens.includes(a)) || (bad.group === f.group && KIN_GROUPS.includes(f.group));

/** 이유식을 짤 수 있는 첫날. 시작을 누르기 전이거나 만 4개월 전이면 null */
export function babyPlanFrom(p: BabyProfile, today: string): string | null {
  if (!p.startedAt) return null;
  const from = p.startedAt > today ? p.startedAt : today;
  return babyContext(p, from).months >= STAGE_FROM.early ? from : null;
}

/** 지켜보는 중인 재료들, 늦게 끝나는 것부터 */
function watchingNow(p: BabyProfile): Watch[] {
  return Object.entries(p.tried).filter(([, t]) => t.result === "watching")
    .map(([id, t]) => ({ id, from: t.firstAt, of: watchSpan(babyFoodById(id) ?? null, p.startedAt, t.firstAt, p.birth) }))
    .sort((a, b) => addDays(b.from, b.of).localeCompare(addDays(a.from, a.of)) || b.from.localeCompare(a.from));
}
function begin(p: BabyProfile, today: string): State {
  const ok = new Set(Object.entries(p.tried).filter(([, t]) => t.result === "ok").map(([id]) => id));
  const bads = Object.entries(p.tried).filter(([, t]) => t.result === "bad");
  const last = bads.map(([, t]) => ({ until: addDays(t.badAt ?? t.firstAt, QUIET_DAYS), name: t.name })).sort((a, b) => b.until.localeCompare(a.until))[0];
  const base = { ok, quiet: last && last.until > today ? last : null, bad: bads.flatMap(([id]) => babyFoodById(id) ?? []) };
  // 여러 가지를 한꺼번에 지켜보는 중이면 가장 늦게 끝나는 것까지 기다린다. 나머지도 아직 괜찮다고 보지 않는다
  const watch = watchingNow(p)[0];
  if (!watch) return { ...base, watch: null, unresolved: null };
  // 지켜볼 날이 다 지났는데 "괜찮았어요"를 아직 안 눌렀으면 오늘은 새 재료를 시작하지 않는다
  return { ...base, watch, unresolved: daysBetween(watch.from, today) >= watch.of ? watch.id : null };
}
/** 그날이 되었을 때: 지켜보는 날이 지났으면 괜찮았다고 보고 넘어간다 (오늘 이미 지난 것은 표시를 기다린다) */
function advance(s: State, date: string, today: string): State {
  if (!s.watch || daysBetween(s.watch.from, date) < s.watch.of) return s;
  if (s.unresolved && date <= today) return s;
  return { ...s, ok: new Set([...s.ok, s.watch.id]), watch: null, unresolved: null };
}

/** 받침에 따라 은/는 */
const topic = (w: string) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return `${w}${c >= 0 && c < 11172 && c % 28 ? "은" : "는"}`; };

type Judge = { ok: true; fresh: string | null } | { ok: false; why: string };
/** 그날의 월령과 그때까지 괜찮았던 재료 (레시피마다 다시 셈하지 않게 하루에 한 번만) */
const ctxOn = (date: string, p: BabyProfile, s: State): BabyContext => ({ ...babyContext(p, date), ok: [...s.ok] });
/** 이 레시피를 그날 줘도 되는가 */
function judge(r: BabyRecipe, date: string, ctx: BabyContext, s: State): Judge {
  const c = checkBabyRecipe(r, ctx);
  // 빼도 되는 재료(skip)도 막는다: 식단에는 "빼고 만들라"는 말이 보이지 않고, 만드는 법에는 넣으라고 적혀 있다
  const no = c.blockers[0] ?? c.skip.find((x) => x.verdict.status === "stop") ?? c.skip[0];
  if (no) return { ok: false, why: `${no.name}: ${no.verdict.label}` };
  if (!babyRecipeReady(c, ctx.months)) return { ok: false, why: `${c.from}개월부터 먹여요` };
  if (c.limit[0]) return { ok: false, why: `${c.limit[0].name}: ${c.limit[0].verdict.label}` };
  if (c.unknown[0]) return { ok: false, why: `${c.unknown[0]}: 이유식 자료에 없는 재료` };
  const fresh = c.fresh.filter((f) => f.id !== s.watch?.id);
  if (fresh.length === 0) return { ok: true, fresh: null };
  if (s.watch) return { ok: false, why: `${babyFoodById(s.watch.id)?.name ?? "다른 재료"} 지켜보는 중이에요. ${topic(fresh[0].name)} 그다음에` };
  if (fresh.length > 1) return { ok: false, why: `처음 먹이는 재료가 ${fresh.length}가지예요 (${fresh.map((f) => f.name).join(", ")})` };
  // 첫 이유식은 쌀미음: 쌀을 먹어 보기 전에 다른 재료부터 시작하지 않는다
  if (!s.ok.has("rice") && fresh[0].id !== "rice") return { ok: false, why: "쌀미음을 먼저 먹여요" };
  const f = babyFoodById(fresh[0].id), near = f && s.bad.find((b) => kin(b, f));
  if (near) return { ok: false, why: `${near.name}에 반응이 있었어요. ${topic(fresh[0].name)} 진료에서 물어본 뒤에` };
  if (s.quiet && date < s.quiet.until) return { ok: false, why: `${s.quiet.name}에 반응이 있었어요. 새 재료는 며칠 쉬어요` };
  return { ok: true, fresh: fresh[0].id };
}
function start(s: State, id: string, date: string, p: BabyProfile): State {
  return { ...s, watch: { id, from: date, of: watchSpan(babyFoodById(id) ?? null, p.startedAt, date, p.birth) }, unresolved: null };
}
/** 고기·생선·달걀이 들었는가 (국물로 우린 것과 빼도 되는 재료는 세지 않는다) */
const hasAnimal = (r: BabyRecipe) => r.ingredients.some((i) => {
  const f = i.strained || i.optional ? null : findBabyFood(i.name);
  return !!f && !/_broth$/.test(f.id) && (f.group === "육류" || f.group === "생선류" || /^egg/.test(f.id));
});
const baseId = (r: BabyRecipe) => r.id.split("+")[0];
const order = (r: BabyRecipe) => RECIPES.findIndex((x) => x.id === baseId(r));
const hasRice = (r: BabyRecipe) => r.ingredients.some((i) => /쌀|밥/.test(i.name));
/** 그 재료가 들었는가 (빼도 되는 것과 우려서 건지는 것도 센다) */
const has = (r: BabyRecipe, id: string) => r.ingredients.some((i) => findBabyFood(i.name)?.id === id);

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
  const meatStart = MEAT_GRUELS.filter((r) => !pool.includes(r)); // 후기에도 고기를 처음 먹이고 지켜볼 때만
  // 후기·완료기 레시피는 재료가 여러 가지라, 먹여 본 것이 적으면 하나도 못 고른다. 그런 날에만 한 가지씩 든 미음으로 이어 간다 (비워 두면 새 재료도 늘지 않는다)
  const thin = BABY_RECIPES.filter((r) => r.kind === "early" && !kinds.includes("early"));
  const planned = new Map((o.planned ?? []).filter((x) => x.date >= first).map((x) => [x.date, babyRecipeById(x.babyId)]));
  const want = new Set(dates.filter((d) => d >= first && !planned.has(d)));
  const all = [...want, ...planned.keys()].sort();
  if (!all.length) return [];
  const inFridge = (r: BabyRecipe) => r.ingredients.filter((i) => (o.fridge ?? []).some((f) => sameFood(i, f))).length;
  const out: BabyDay[] = [];
  const last = new Map<string, number>(); // 레시피 → 마지막으로 준 날의 순번
  let s = begin(p, o.today);
  for (const [n, date] of all.entries()) {
    s = advance(s, date, o.today);
    if (!want.has(date)) {
      const r = planned.get(date);
      const j = r && judge(r, date, ctxOn(date, p, s), s);
      if (r && j?.ok) { if (j.fresh) s = start(s, j.fresh, date, p); last.set(baseId(r), n); }
      continue;
    }
    const ctx = ctxOn(date, p, s), { months } = ctx;
    const watchIron = !!s.watch && IRON.includes(s.watch.id);
    const needIron = months >= 6 && !watchIron && !IRON.some((x) => s.ok.has(x));
    // 고기를 먹기 시작한 뒤에는 날마다: 고기·생선·달걀이 없는 메뉴에는 괜찮았던 고기를 곁들인다
    const meats = months >= 6 ? IRON.filter((x) => s.ok.has(x)) : [];
    const meaty = (list: BabyRecipe[]) => list.flatMap((r) => (hasAnimal(r) ? [r] : hasRice(r) && r.id !== "rice-gruel" ? meats.flatMap((m) => withMeat(r, m) ?? []) : []));
    // 앞의 것에서 고를 수 없을 때만 다음 것
    const tiers = [
      ...(meats.length ? [() => meaty(pool), () => [...meaty(thin), ...meatStart]] : []),
      () => (needIron || watchIron ? [...pool, ...meatStart] : pool),
      () => [...pool, ...meatStart, ...thin],
    ];
    const score = (r: BabyRecipe) => {
      const j = judge(r, date, ctx, s);
      if (!j.ok) return [];
      let score = inFridge(r) * 6 - Math.max(0, kinds.indexOf(r.kind)) * 12;
      if (s.watch) score += has(r, s.watch.id) ? 60 : 0; // 지켜보는 재료는 그동안 계속 먹인다
      else if (j.fresh) {
        const f = babyFoodById(j.fresh)!;
        // 새 재료 시작: 철분이 먼저, 그다음 알레르기를 잘 일으키지 않는 채소, 이른 개월 수부터
        score += 40 + (needIron && IRON.includes(f.id) ? 80 : 0) - f.allergens.length * 10 - f.from * 2 + (f.group === "채소류" ? 8 : 0) + (HOME.has(f.id) ? 10 : 0);
      }
      if (r.id.endsWith(`+${IRON[1]}`)) score -= 2;
      const gap = last.has(baseId(r)) ? n - last.get(baseId(r))! : 99;
      score -= gap === 1 ? 40 : gap === 2 ? 25 : gap <= 4 ? 15 : gap <= 7 ? 8 : 0;
      return [{ r, fresh: j.fresh, score }];
    };
    type Option = ReturnType<typeof score>[number];
    let list: Option[] = [];
    for (const tier of tiers) {
      const options = tier().flatMap(score).sort((a, b) => b.score - a.score || order(a.r) - order(b.r));
      // 지켜보는 재료가 든 것이 있으면 그 안에서만 고른다. 없으면 다음 것에서 찾아본다
      const watching = s.watch ? options.filter((x) => has(x.r, s.watch!.id)) : [];
      if (watching.length) { list = watching; break; }
      if (!list.length) list = options;
      if (list.length && !s.watch) break;
    }
    const no = new Set(o.rejected?.[date] ?? []);
    const pick = list.find((x) => !no.has(x.r.id)) ?? list[0];
    if (!pick) continue;
    if (pick.fresh) s = start(s, pick.fresh, date, p);
    last.set(baseId(pick.r), n);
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
  // 같은 날에 두 줄이 있으면(가족 둘이 함께 짰을 때) 안 되는 쪽의 이유를, 없으면 처음 먹이는 재료가 있는 쪽을 남긴다
  const put = (date: string, n: BabyPlanNote) => {
    const had = out.get(date);
    if (!had || (!had.stop && (n.stop || n.fresh || !had.fresh))) out.set(date, n);
  };
  const first = babyPlanFrom(p, today);
  let s = begin(p, today);
  for (const e of [...entries].filter((x) => x.date >= today).sort((a, b) => a.date.localeCompare(b.date))) {
    const none = { fresh: null, watch: null };
    if (!first || e.date < first) { put(e.date, { ...none, stop: p.startedAt ? "아직 시작할 때가 아니에요" : "이유식을 시작하면 보여요" }); continue; }
    s = advance(s, e.date, today);
    const r = babyRecipeById(e.babyId);
    if (!r) { put(e.date, { ...none, stop: "이유식 표에 없는 메뉴예요" }); continue; }
    const j = judge(r, e.date, ctxOn(e.date, p, s), s);
    if (!j.ok) { put(e.date, { ...none, stop: j.why }); continue; }
    if (j.fresh) s = start(s, j.fresh, e.date, p);
    put(e.date, { ...tell(j.fresh, s, e.date), stop: null });
  }
  return out;
}

/** 먹여 본 재료 기록이 적어 같은 메뉴만 되풀이되는가 (초기에는 원래 그렇다) */
export function babyWeekMonotone(p: BabyProfile, days: { recipe: BabyRecipe }[]): boolean {
  const stage = babyStage(p);
  if ((stage === "late" || stage === "done") && days.some((d) => d.recipe.kind === "early" && !MEAT_GRUELS.some((m) => m.id === baseId(d.recipe)))) return true;
  return stage !== "early" && days.length >= 5 && new Set(days.map((d) => baseId(d.recipe))).size <= 2;
}
/** 이상 반응 뒤라 새 재료를 쉬는 중이면 그 재료 이름 */
export function babyPausedBy(p: BabyProfile, today: string): string | null {
  return begin(p, today).quiet?.name ?? null;
}
/** 지켜볼 날이 지났는데 괜찮았는지 아직 표시하지 않은 재료 */
export function babyToConfirm(p: BabyProfile, today: string): string | null {
  const w = watchingNow(p).reverse().find((x) => daysBetween(x.from, today) >= x.of);
  return w ? babyFoodById(w.id)?.name ?? p.tried[w.id].name : null;
}
/**
 * 만 6개월이 지났고 쌀을 먹어 봤는데 고기·생선·달걀이 없는 날이 있는가.
 * "ask" 는 고기에 이상 반응이 있던 아기: 다른 철분 음식을 앱이 고르지 않고 진료에서 정하게 한다
 */
export function babyIronGap(p: BabyProfile, entries: { date: string; babyId?: string }[], today: string): "missing" | "ask" | null {
  if (!p.startedAt || p.tried.rice?.result !== "ok") return null;
  const gap = entries.some((e) => { const r = babyRecipeById(e.babyId); return !!r && e.date >= today && babyContext(p, e.date).months >= 6 && !hasAnimal(r); });
  return !gap ? null : IRON.some((id) => p.tried[id]?.result === "bad") ? "ask" : "missing";
}
/** 장보기에 넣을 이유식 재료 (쌀·물처럼 늘 있는 것은 뺀다) */
export function babyShoppingRecipe(r: BabyRecipe): Pick<BabyRecipe, "title" | "ingredients"> & { servingsBase: number } {
  return { title: r.title, servingsBase: 1, ingredients: r.ingredients.filter((i) => !i.optional && !/^(?:불린\s*)?(?:쌀|찹쌀)$|밥$|^물$|분유|모유/.test(i.name)) };
}
/** 그 주에 짤 날짜 */
export const babyDates = (start: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(start, i));
