/**
 * 이유식 모드: AI가 규칙을 어겨도 아기에게 안 되는 재료가 화면까지 가지 않게, 답을 앱의 표로 다시 본다.
 */
import { checkBabyFood, checkBabyIngredients, findBabyFood, type BabyContext, type MenuSuggestion, type RecipeDraft } from "@cook/shared";
import { billedError } from "./ai";

/** 냉장고 목록에서 지금 먹일 수 있는 것만 (모르는 재료·간 센 것은 뺀다) */
export function babyUsable<T extends { name: string }>(items: T[], b: BabyContext): T[] {
  return items.filter((i) => ["ok", "new"].includes(checkBabyFood(i.name, b).status));
}

/** 추천: 재료가 하나라도 안 되거나 처음 먹이는 재료가 두 가지 이상이면 버린다 */
export function babySafeSuggestions(list: MenuSuggestion[], b: BabyContext): { list: MenuSuggestion[]; dropped: number } {
  const keep = list.filter((s) => {
    const names = [...s.uses, ...s.missing];
    const c = checkBabyIngredients(names.map((name) => ({ name })), b);
    if (c.blockers.length || c.unknown.length) return false;
    if (names.some((n) => checkBabyFood(n, b).status === "limit")) return false;
    // 요리 이름에 안 되는 재료가 드러난 것 (예: "꿀 고구마 무스", "두부 간장조림")
    if (s.title.split(/[\s·]+/).some((w) => { const f = findBabyFood(w); return f && ["stop", "later", "limit"].includes(checkBabyFood(f.name, b).status); })) return false;
    // 처음 시작할 때(먹어 본 재료 없음)는 쌀과 한 가지까지
    return c.fresh.length <= (b.ok.length ? 1 : 2);
  });
  return { list: keep, dropped: list.length - keep.length };
}

/** 레시피에서 문제가 되는 재료 (없으면 빈 배열) */
export function babyProblems(r: Pick<RecipeDraft, "ingredients">, b: BabyContext): string[] {
  const c = checkBabyIngredients(r.ingredients, b);
  // 선택 재료라도 월령이 안 된 것은 이유식 레시피에 두지 않는다
  return [...c.blockers, ...c.skip].map((x) => `${x.name}(${x.verdict.label})`);
}

/** 이유식 레시피를 만들고, 안 되는 재료가 들어 있으면 이유를 알려 주고 한 번만 다시 만든다 */
export async function withBabyCheck<T extends { recipe: RecipeDraft }>(b: BabyContext, make: (fix: string | null) => Promise<T>): Promise<T> {
  const tag = (x: T): T => ({ ...x, recipe: { ...x.recipe, tags: [...new Set(["이유식", ...x.recipe.tags])].slice(0, 6) } });
  const first = await make(null);
  const p = babyProblems(first.recipe, b);
  if (!p.length) return tag(first);
  const second = await make(`앞서 만든 레시피에 ${b.months}개월 아기에게 안 되는 재료가 있었습니다: ${p.join(", ")}. 그 재료를 빼고 다시 만들어 주세요.`);
  const q = babyProblems(second.recipe, b);
  if (q.length) throw billedError(`${b.months}개월에 안 맞는 재료(${q.join(", ")})가 계속 들어가서 보여 드리지 않았어요. 다른 메뉴로 해 주세요`, 422);
  return tag(second);
}
