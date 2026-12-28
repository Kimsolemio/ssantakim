/**
 * 한 주 식단 짜기 (우리 식사). AI 없이 저장한 레시피와 냉장고만으로 고른다.
 * - 날짜 순서대로 고르고, 앞에서 쓴 재료는 냉장고에서 뺀 셈 친다 (두부 한 모를 세 번 쓰지 않게)
 * - 기한이 먼저 오는 재료를 먼저 쓴다. 그날 이미 기한이 지난 것은 없는 것으로 본다
 * - 같은 주에 같은 요리는 한 번만, 요즘 해 먹은 것과 어제와 주재료가 같은 것은 뒤로
 * - 이유식 레시피와 싫어하는 재료가 든 레시피는 넣지 않는다
 */
import { isBabyRecipe } from "./babyfood/logic";
import { findDislikes } from "./dislikes";
import { daysUntil, provisionalKey } from "./keys";
import { matchIngredient, planDeductions, sameFood, type MatchOptions } from "./matching";
import { scaleIngredients } from "./scale";
import type { FridgeItem, Ingredient, MealSlot, Recipe } from "./schemas";

const SLOT_ORDER: MealSlot[] = ["아침", "점심", "저녁"];
export type PlanCell = { date: string; slot: MealSlot };
export const cellKey = (c: PlanCell) => `${c.date}|${c.slot}`;
export const byCell = (a: PlanCell, b: PlanCell) => a.date.localeCompare(b.date) || SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot);

type RecipeLike = Pick<Recipe, "title" | "ingredients" | "servingsBase" | "cookedLog" | "tags" | "favorite"> & { id: string };
type FridgeLike = Pick<FridgeItem, "name" | "key" | "qty" | "unit" | "expiresAt">;

export type WeekPick<R> = PlanCell & {
  recipe: R | null;
  /** 그날 냉장고에 없거나 모자란 것 */
  missing: string[];
  /** 이 요리가 쓰는, 기한이 가까운(그날부터 3일 안) 냉장고 품목 */
  expiring: { name: string; expiresAt: string }[];
};

export type WeekOptions = MatchOptions & {
  servings: number;
  dislikes?: readonly string[];
  /** 이미 정해 둔 식단 (레시피가 있는 것): 냉장고에서 먼저 쓰고, 같은 요리를 또 고르지 않는다 */
  planned?: (PlanCell & { recipe: RecipeLike; servings: number })[];
  /** 그 칸에서 "다른 걸로"를 누른 레시피 id */
  rejected?: Record<string, readonly string[]>;
  /** 칸마다 이미 정한 레시피 id (그대로 둔다) */
  fixed?: Record<string, string>;
  today: string;
};

const dayOf = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
/** 주재료 하나 (어제와 겹치는지 볼 때): 고기·생선·두부 같은 첫 주재료 */
const mainOf = (r: RecipeLike): Ingredient | undefined => r.ingredients.find((i) => i.group === "주재료" && !i.optional) ?? r.ingredients[0];

/** 이 레시피로 우리 식단을 짜도 되는가. 싫어하는 재료에는 알레르기도 적어 두므로, 빼도 되는(선택) 재료여도 앱이 먼저 권하지 않는다 */
export function plannable(r: Pick<Recipe, "title" | "ingredients" | "tags">, dislikes: readonly string[] = []): boolean {
  return !isBabyRecipe(r.tags) && findDislikes([{ name: r.title }, ...r.ingredients], dislikes).length === 0;
}
/** 빈 칸에 넣을 수 있는 저장한 요리의 수. 이름이 같은 레시피는 한 주에 한 번만 고르므로 하나로 센다 */
export function pickableCount(recipes: readonly RecipeLike[], opts: Pick<WeekOptions, "dislikes" | "planned">): number {
  const ids = new Set(opts.planned?.map((p) => p.recipe.id)), names = new Set(opts.planned?.map((p) => provisionalKey(p.recipe.title)));
  return new Set(recipes.filter((r) => !ids.has(r.id) && plannable(r, opts.dislikes)).map((r) => provisionalKey(r.title)).filter((n) => !names.has(n))).size;
}
/** meals 를 해 먹고 난 뒤 date 에 아직 쓸 수 있는 냉장고 품목 (모자란 날의 새 메뉴를 물을 때: 이미 쓰기로 한 것과 그 전에 기한이 지나는 것은 뺀다) */
export function fridgeLeftFor<F extends FridgeLike>(date: string, meals: readonly { recipe: RecipeLike; servings: number }[], fridge: F[], opts: MatchOptions): F[] {
  const at = dayOf(date);
  return meals.reduce((left, m) => use(left, m.recipe, m.servings, opts), fridge).filter((f) => { const d = daysUntil(f.expiresAt, at); return d == null || d >= 0; });
}

function use<F extends FridgeLike>(fridge: F[], r: RecipeLike, servings: number, opts: MatchOptions): F[] {
  let left = fridge;
  for (const ing of scaleIngredients(r.ingredients, r.servingsBase, servings)) {
    if (ing.optional) continue;
    for (const d of planDeductions(matchIngredient(ing, left, opts))) {
      if (!d.use || d.item.qty == null) continue;
      const qty = Math.max(0, d.item.qty - d.use);
      left = qty <= 1e-9 ? left.filter((x) => x !== d.item) : left.map((x) => (x === d.item ? { ...x, qty } : x));
    }
  }
  return left;
}

function fit<R extends RecipeLike, F extends FridgeLike>(recipe: R, date: string, fridge: F[], servings: number, opts: MatchOptions) {
  const at = dayOf(date);
  const fresh = fridge.filter((f) => { const d = daysUntil(f.expiresAt, at); return d == null || d >= 0; });
  let needed = 0, have = 0, urgency = 0;
  const missing: string[] = [];
  const expiring = new Map<string, string>();
  for (const ing of scaleIngredients(recipe.ingredients, recipe.servingsBase, servings)) {
    if (ing.optional) continue;
    const m = matchIngredient(ing, fresh, opts);
    if (m.status === "always" || m.status === "staple") continue;
    needed++;
    if (m.status === "missing" || m.status === "short") missing.push(ing.name); else have++;
    for (const it of m.items) {
      const d = daysUntil(it.expiresAt, at);
      if (d == null || it.expiresAt == null) continue;
      if (d <= 3) expiring.set(it.name, it.expiresAt);
      urgency += d <= 1 ? 25 : d <= 3 ? 15 : d <= 6 ? 6 : 0;
    }
  }
  return { needed, have, missing, urgency, expiring: [...expiring].map(([name, expiresAt]) => ({ name, expiresAt })) };
}

/** 빈 칸들을 채운다. 고를 레시피가 모자라면 recipe 가 null 인 칸이 남는다 */
export function draftWeek<R extends RecipeLike, F extends FridgeLike>(cells: PlanCell[], recipes: R[], fridge: F[], opts: WeekOptions): WeekPick<R>[] {
  const pool = recipes.filter((r) => plannable(r, opts.dislikes));
  const planned = [...(opts.planned ?? [])].sort(byCell);
  const taken = new Set<string>([...planned.map((p) => p.recipe.id), ...Object.values(opts.fixed ?? {})]);
  const pins = new Set(Object.values(opts.fixed ?? {}));
  const names = new Set([...planned.map((p) => p.recipe), ...recipes.filter((r) => pins.has(r.id))].map((r) => provisionalKey(r.title)));
  const mains = new Map<string, Ingredient | undefined>(planned.map((p) => [p.date, mainOf(p.recipe)]));
  let left: F[] = fridge;
  const todo = [...cells].sort(byCell);
  const out: WeekPick<R>[] = [];
  let k = 0;
  for (const cell of todo) {
    // 앞 날짜에 정해 둔 식단이 먼저 쓴다
    while (k < planned.length && byCell(planned[k], cell) <= 0) { left = use(left, planned[k].recipe, planned[k].servings, opts); k++; }
    const key = cellKey(cell);
    const no = new Set(opts.rejected?.[key] ?? []);
    const pinned = opts.fixed?.[key];
    const yesterday = mains.get(prevDay(cell.date));
    const choices = (pinned ? pool.filter((r) => r.id === pinned) : pool.filter((r) => !taken.has(r.id) && !names.has(provisionalKey(r.title)) && !no.has(r.id))).map((recipe, order) => {
      const f = fit(recipe, cell.date, left, opts.servings, opts);
      const last = recipe.cookedLog[recipe.cookedLog.length - 1]?.date;
      const ago = last ? (dayOf(cell.date).getTime() - new Date(last).getTime()) / 86_400_000 : 99;
      const main = mainOf(recipe);
      const score = (f.needed ? (f.have / f.needed) * 100 : 50) - f.missing.length * 5 + f.urgency
        - (ago < 7 ? 45 : ago < 14 ? 15 : 0) - (main && yesterday && sameFood(main, yesterday) ? 30 : 0) + (recipe.favorite ? 8 : 0);
      return { recipe, f, score, order };
    }).sort((a, b) => b.score - a.score || a.order - b.order);
    const best = choices[0];
    if (!best) { out.push({ ...cell, recipe: null, missing: [], expiring: [] }); continue; }
    taken.add(best.recipe.id);
    names.add(provisionalKey(best.recipe.title));
    mains.set(cell.date, mainOf(best.recipe));
    out.push({ ...cell, recipe: best.recipe, missing: best.f.missing, expiring: best.f.expiring });
    left = use(left, best.recipe, opts.servings, opts);
  }
  return out;
}

function prevDay(iso: string): string {
  const d = dayOf(iso); d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 레시피 없이 이름만 있는 메뉴의 살 것을 장보기 계산에 넣을 수 있는 모양으로 (양은 모른다) */
export function needsAsRecipe(title: string, needs: readonly string[]): Pick<Recipe, "title" | "ingredients" | "servingsBase"> {
  return { title, servingsBase: 1, ingredients: needs.map((name) => ({ name, key: provisionalKey(name), qty: null, unit: "기타", scalable: false, optional: false, group: "주재료" })) };
}
