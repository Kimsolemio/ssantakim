/**
 * 이유식 모드: AI가 규칙을 어겨도 아기에게 안 되는 재료가 화면까지 가지 않게, 답을 앱의 표로 다시 본다.
 * 재료 목록만이 아니라 제목·만드는 법·메모·팁·짧은 설명까지 본다 (목록에는 없고 만드는 법에만 "꿀 1큰술"이 나오는 일이 있다)
 */
import {
  blockUnknown, checkBabyFood, checkBabyIngredients, foodNamesIn, reviewBabyRecipe, scanBabyText,
  type BabyContext, type BabyHit, type MenuSuggestion, type RecipeDraft, type SubstituteResult,
} from "@cook/shared";
import { billedError, GenerationError } from "./ai";

const show = (h: BabyHit) => `${h.word}(${h.verdict.label})`;

/** 냉장고 목록에서 지금 먹일 수 있는 것만 (모르는 재료·간 센 것은 뺀다) */
export function babyUsable<T extends { name: string }>(items: T[], b: BabyContext): T[] {
  return items.filter((i) => ["ok", "new"].includes(checkBabyFood(i.name, b).status));
}

/** 추천: 재료가 하나라도 안 되거나 처음 먹이는 재료가 두 가지 이상이면 버린다 */
export function babySafeSuggestions(list: MenuSuggestion[], b: BabyContext): { list: MenuSuggestion[]; dropped: number } {
  const keep = list.filter((s) => {
    const names = [...s.uses, ...s.missing];
    const c = checkBabyIngredients(names.map((name) => ({ name })), b);
    if (c.blockers.length || c.unknown.length || (b.months < 24 && c.limit.length)) return false;
    // 요리 이름·이유에 안 되는 재료가 드러난 것 (예: "꿀 고구마 무스", "두부간장조림", "꿀을 살짝 넣으면 잘 먹어요")
    if (serious(scanBabyText(s.title, b, { known: names, title: true }), b).length || badText(s.reason, b, names)) return false;
    // 처음 시작할 때(먹어 본 재료 없음)는 쌀과 한 가지까지
    return c.fresh.length <= (b.ok.length ? 1 : 2);
  });
  return { list: keep, dropped: list.length - keep.length };
}

/** 레시피에서 문제가 되는 것 (없으면 빈 배열) */
export function babyProblems(r: Pick<RecipeDraft, "ingredients"> & Partial<Pick<RecipeDraft, "title" | "steps">>, b: BabyContext): string[] {
  const v = reviewBabyRecipe(r, b);
  // 선택 재료라도 월령이 안 된 것은 이유식 레시피에 두지 않는다. 간·당은 두 돌 전에는 받지 않는다
  return [...v.bad.map(show), ...(b.months < 24 ? v.caution.map(show) : []), ...v.unknown.filter((n) => blockUnknown(n, b)).map((n) => `${n}(이유식 표에 없는 재료)`)];
}

/** 두 돌이 지나면 간은 "되도록 적게"일 뿐이라 막지 않는다 */
const serious = (hits: BabyHit[], b: BabyContext) => hits.filter((h) => h.verdict.status !== "limit" || b.months < 24);
const badText = (text: string, b: BabyContext, known: string[] = []) => serious(scanBabyText(text, b, { known }), b).length > 0;

/** 레시피는 괜찮은데 팁·재료 메모에만 안 되는 재료가 나오면 그 줄만 지운다 */
function cleanNotes(r: RecipeDraft, b: BabyContext): RecipeDraft {
  const known = r.ingredients.map((i) => i.name);
  const { unknown, caution } = reviewBabyRecipe(r, b);
  const check = [
    ...(unknown.length ? [`${unknown.join(", ")}: 이유식 표에 없는 재료예요. 먹이기 전에 확인해 주세요`] : []),
    ...(caution.length ? [`${caution.map((h) => h.word).join(", ")}: 되도록 적게 쓰거나 빼 주세요`] : []),
  ];
  return {
    ...r,
    tips: [...check, ...r.tips.filter((t) => !badText(t, b, known))].slice(0, 10),
    ingredients: r.ingredients.map((i) => (i.note && badText(i.note, b, known) ? { ...i, note: undefined } : i)),
  };
}

/**
 * 만드는 법에서, 이 레시피의 재료와 상관없는 문장에 안 되는 재료가 나오면 그 문장만 지운다.
 * "소금은 넣지 않아요"를 잘못 읽었어도, "마지막에 꿀을 둘러요"가 끼어들었어도 지우면 안전하고, 레시피는 그대로 쓸 수 있다.
 * 익히는 말이나 다른 음식 이름이 하나라도 있는 문장("소고기와 간장을 볶아요")은 지우면 고기를 익히는 순서까지 사라지므로, 두고 다시 만들게 한다
 */
const COOKS = /익|끓|삶|데치|데쳐|볶|찌|쪄|찐|굽|구워|부치|부쳐|조리|졸|불을|불에|중불|약불|강불|센불|냄비|팬|오븐|전자레인지|분간|\d\s*분|고기|생선|채소|야채|해물|재료|육수|국물|가열|데우|데운|데워|중탕|에어프라이|온도|핏기|가시|뼈|크기|자른|잘라|목에|질식|씻|알레르기|으깨|갈아|다져|썰/u;
function dropLoose(r: RecipeDraft, b: BabyContext): RecipeDraft {
  const known = r.ingredients.map((i) => i.name);
  const words = known.flatMap((n) => n.split(/[^\p{L}]+/u)).filter(Boolean);
  const loose = (s: string) => {
    if (COOKS.test(s)) return false;
    const hits = serious(scanBabyText(s, b, { known }), b).map((h) => h.word);
    if (!hits.length) return false;
    const rest = hits.reduce((t, h) => t.split(h).join(" "), s);
    return !words.some((k) => rest.includes(k)) && foodNamesIn(rest).length === 0;
  };
  const steps = r.steps.map((s) => ({ ...s, text: s.text.split(/(?<=[.!?。])\s+|\n+/).filter((x) => !loose(x)).join(" ").trim() })).filter((s) => s.text);
  return steps.length ? { ...r, steps: steps.map((s, i) => ({ ...s, order: i + 1 })) } : r;
}

/** 이유식 레시피를 만들고, 안 되는 재료가 들어 있으면 이유를 알려 주고 한 번만 다시 만든다 */
export async function withBabyCheck<T extends { recipe: RecipeDraft }>(b: BabyContext, make: (fix: string | null) => Promise<T>): Promise<T> {
  const done = (x: T): T => ({ ...x, recipe: { ...cleanNotes(x.recipe, b), tags: [...new Set(["이유식", ...x.recipe.tags])].slice(0, 6) } });
  const clean = async (fix: string | null): Promise<T> => { const x = await make(fix); return { ...x, recipe: dropLoose(x.recipe, b) }; };
  const first = await clean(null);
  const p = babyProblems(first.recipe, b);
  if (!p.length) return done(first);
  // 첫 번은 이미 요금이 나갔다: 두 번째를 못 불러도 사용량을 돌려주지 않는다
  const second = await clean(`앞서 만든 레시피에 ${b.months}개월 아기에게 안 되는 재료가 있었습니다: ${p.join(", ")}. 그 재료를 재료 목록과 만드는 법, 제목에서 모두 빼고, "쓸 수 있는 재료"만으로 다시 만들어 주세요.`)
    .catch((e) => { if (e instanceof GenerationError) e.billed = true; throw e; });
  const q = babyProblems(second.recipe, b);
  if (q.length) throw billedError(`${b.months}개월에 안 맞는 재료(${q.join(", ")})가 계속 들어가서 보여 드리지 않았어요. 다른 메뉴로 해 주세요`, 422);
  return done(second);
}

/** 바꾸기의 짧은 설명: 안 되는 재료를 넣었다는 말이면 다른 말로 바꾼다 */
export function babySummary(summary: string, b: BabyContext, known: string[]): string {
  return badText(summary, b, known) ? `${b.months}개월에 맞게 바꿨어요` : summary;
}

/**
 * 물어보기: 답을 지우면 응급 안내까지 사라질 수 있어 그대로 두고, 안 되는 재료가 "넣어도 되는 것"처럼 나오면 경고를 붙인다.
 * 119 안내가 있으면 그것이 먼저 보이게 뒤에 붙인다
 */
export function babyAnswer(answer: string, b: BabyContext): string {
  const hits = serious(scanBabyText(answer, b), b);
  if (!hits.length) return answer;
  const honey = hits.some((h) => h.verdict.food?.id === "honey");
  const warn = `**${b.months}개월 아기에게 안 되는 재료가 나왔어요: ${hits.map(show).join(", ")}.** ${honey ? "꿀은 익혀도 돌 전에는 절대 먹이지 않아요. " : ""}답과 달라도 앱의 이유식 표를 따라 주세요.`;
  return /119/.test(answer) ? `${answer}\n\n${warn}` : `${warn}\n\n${answer}`;
}

/** 대체 재료: 지금 먹일 수 있다고 확인된 것만 남긴다 */
export function babySubstitutes(items: SubstituteResult["items"], b: BabyContext): SubstituteResult["items"] {
  return items.map((it) => ({ ...it, options: it.options.filter((o) => ["ok", "new"].includes(checkBabyFood(o.name, b).status) && !badText(o.how, b, [o.name])) }));
}

/** 이어서 물어볼 말: "조청은 넣어도 되죠?"처럼 안 되는 재료를 권하는 것은 뺀다 */
export const babyFollowups = (list: string[], b: BabyContext): string[] => list.filter((q) => /언제|몇\s*개월|왜/.test(q) || !badText(q, b));
