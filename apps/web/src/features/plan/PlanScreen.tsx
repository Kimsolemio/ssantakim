import { useDay } from "../../lib/day";
import { useMemo, useState } from "react";
import { Baby, CalendarDays, Check, ChevronRight, Plus } from "lucide-react";
import {
  addDays, babyRecipeById, babyShoppingRecipe, combinePlanIngredients, daysUntil, formatAmount, isBabyRecipe, needsAsRecipe, planShopping, plannable, provisionalKey, reviewBabyWeek, weekDays,
  DEFAULT_STAPLES, type MealSlot,
} from "@cook/shared";
import { useFamily } from "../../lib/family";
import { useAuth } from "../../lib/auth";
import { useNav } from "../../lib/nav";
import { normalizeKeysInBackground } from "../../lib/normalize";
import { writeErrorMessage } from "../../lib/write";
import { FullScreen } from "../../components/FullScreen";
import { Sheet } from "../../components/Sheet";
import { Button } from "../../components/ui/Button";
import { Card, GroupLabel, SectionHeader, TextAction, rowLine, rowLineInset, rowLinePlain } from "../../components/ui/Section";
import { IconThumb } from "../../components/ui/FoodThumb";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Stepper } from "../../components/ui/Stepper";
import { SearchField } from "../../components/ui/Field";
import { ChoiceChip } from "../../components/ui/Chip";
import { Checkbox } from "../../components/ui/Toggle";
import { EmptyState } from "../../components/ui/EmptyState";
import { useToast } from "../../components/ui/Toast";
import { useBaby } from "../baby/useBaby";
import { josa } from "../recipes/FridgeCheck";
import { useRecipes, type RecipeDoc } from "../recipes/useRecipes";
import { useFridge } from "../fridge/useFridge";
import { useShopping, addShoppingItems } from "../shopping/useShopping";
import { BabyPlanRow, BabyPlanScreen } from "./BabyPlan";
import { DraftWeekSheet } from "./DraftWeek";
import { DayRow, EntryThumb, MealButton, WEEK, WeekNav, dateParts, dayWord, defaultPlanWeek, weekdayName } from "./parts";
import { SLOTS, addPlanEntries, addPlanEntry, isBabyEntry, removePlanEntry, usePlan, type NewPlanEntry, type PlanDoc } from "./usePlan";

const SLOT_OPTIONS = SLOTS.map((s) => ({ value: s, label: s }));
type Finder = (e: PlanDoc) => RecipeDoc | undefined;
/** 식단 줄의 레시피. 아직 레시피가 없던 새 메뉴는 같은 이름으로 저장한 것이 있으면 그것 (싫어하는 재료가 든 것은 잇지 않는다) */
function useFinder(recipes: RecipeDoc[], dislikes?: readonly string[]): Finder {
  return useMemo(() => {
    const byId = new Map(recipes.map((r) => [r.id, r]));
    const byName = new Map(recipes.filter((r) => plannable(r, dislikes)).map((r) => [provisionalKey(r.title), r]));
    return (e) => (e.recipeId ? byId.get(e.recipeId) : byName.get(provisionalKey(e.title)));
  }, [recipes, dislikes]);
}
const asNew = (e: PlanDoc): NewPlanEntry => ({ date: e.date, slot: e.slot, recipeId: e.recipeId, title: e.title, servings: e.servings, kind: e.kind, babyId: e.babyId, needs: e.needs });
/** 고르는 중인 칸: replace 가 있으면 그 줄을 바꾼다 */
type Picking = { date: string; slot: MealSlot; servings?: number; replace?: PlanDoc };

/** 식단 (전체화면). 한 주를 한 화면에. 오늘부터 남은 식단의 부족한 재료를 한 번에 장보기에 담는다 */
export function PlanScreen({ initialStart, onClose }: { initialStart?: string; onClose: () => void }) {
  const { familyId, family } = useFamily();
  const { user } = useAuth();
  const { openRecipe, openGenerate } = useNav();
  const { baby } = useBaby();
  const toast = useToast();
  const today = useDay();
  const [start, setStart] = useState(() => initialStart ?? defaultPlanWeek(today));
  const { entries: all, loading } = usePlan(familyId, start);
  const entries = useMemo(() => all.filter((e) => !isBabyEntry(e)), [all]);
  // 장보기 계산은 오늘부터 보고 있는 주의 끝까지 (금요일에 다음 주를 보면 이번 주 남은 날도 함께 센다)
  const end = addDays(start, 6);
  const span = end >= today ? (daysUntil(end) ?? 0) + 1 : 0;
  const { entries: ahead } = usePlan(familyId, today, Math.max(span, 1));
  const { recipes } = useRecipes(familyId);
  const { items: fridge, loading: fridgeLoading } = useFridge(familyId);
  const { items: shopping, loading: shoppingLoading } = useShopping(familyId);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [babyOpen, setBabyOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const find = useFinder(recipes, family?.profile.dislikes);
  const profileStaples = family?.profile.staples;
  const staples = useMemo(() => profileStaples ?? [...DEFAULT_STAPLES], [profileStaples]);

  // 지난 날은 이미 먹었다고 보고, 오늘부터 남은 식단만 센다. 이유식은 지금 줘도 되는 것만
  const upcoming = useMemo(() => {
    if (span <= 0) return [];
    const okBaby = baby ? reviewBabyWeek(baby, ahead.filter(isBabyEntry), today) : null;
    return ahead.flatMap((e) => {
      if (isBabyEntry(e)) {
        const r = okBaby?.get(e.date)?.stop === null ? babyRecipeById(e.babyId) : undefined;
        return r ? [{ recipe: { ...babyShoppingRecipe(r), title: `이유식 ${r.title}` }, servings: 1 }] : [];
      }
      const r = find(e);
      return r ? [{ recipe: r, servings: e.servings }] : e.needs?.length ? [{ recipe: needsAsRecipe(e.title, e.needs), servings: 1 }] : [];
    });
  }, [span, ahead, find, baby, today]);
  const rows = useMemo(() => planShopping(combinePlanIngredients(upcoming), fridge, { staples }, shopping), [upcoming, fridge, staples, shopping]);
  const pending = rows.filter((r) => !r.covered && !r.unsure);

  const days = weekDays(start);
  const blank = days.filter((d) => d >= today && !entries.some((e) => e.date === d));
  const opened = entries.find((e) => e.id === openId);

  const remove = async (e: PlanDoc) => {
    if (!familyId || !user) return;
    setOpenId(null);
    try {
      await removePlanEntry(familyId, e.id);
      toast.show(`${dayWord(e.date, today)} ${e.slot}에서 뺐어요`, {
        raised: true,
        action: { label: "되돌리기", onClick: () => { void addPlanEntry(familyId, user.uid, asNew(e)).catch((err) => toast.show(`되돌리지 못했어요: ${writeErrorMessage(err)}`, { kind: "error", raised: true })); } },
      });
    } catch (err) { toast.show(`빼지 못했어요: ${writeErrorMessage(err)}`, { kind: "error", raised: true }); }
  };

  // 큰 단추는 하나만: 비어 있으면 짜기, 살 것이 있으면 장보기
  const none = entries.length === 0 && blank.length > 0;
  const fill = blank.length > 0 && <Button variant={none ? "primary" : "ghost"} size={none ? "lg" : "md"} block className={none ? "" : "mt-1"} disabled={loading} onClick={() => setDrafting(true)} data-testid="plan-draft-open">{none ? "한 주 식단 짜기" : "빈 날 채우기"}</Button>;
  const shop = upcoming.length === 0 ? null : fridgeLoading || shoppingLoading
    ? <Button block disabled>냉장고 확인 중…</Button>
    : pending.length === 0
      ? <p className="flex h-12 items-center justify-center gap-2 text-callout text-ink-2" data-testid="plan-shopping-done"><Check size={18} aria-hidden className="text-success" />{rows.some((r) => r.covered) ? "부족한 재료는 장보기에 다 담았어요" : "남은 식단 재료가 냉장고에 다 있어요"}</p>
      : <Button block variant={none ? "secondary" : "primary"} className={none ? "mt-2" : ""} onClick={() => setShopOpen(true)} data-testid="plan-shopping">살 재료 담기 ({pending.length}개)</Button>;
  const footer = none ? <>{fill}{shop}</> : shop || fill ? <>{shop}{fill}</> : undefined;

  return (
    <FullScreen title="식단" onClose={onClose} canvas footer={footer}>
      <WeekNav start={start} today={today} onChange={setStart} />
      <Card className="mx-5 overflow-hidden"><ul>
        {days.map((d) => {
          const list = entries.filter((e) => e.date === d);
          const past = d < today;
          return (
            <DayRow key={d} date={d} today={today}>
              {list.map((e) => {
                const r = find(e);
                const bits = [d === today ? `오늘 ${e.slot}` : list.length > 1 || e.slot !== "저녁" ? e.slot : "", r ? "" : e.recipeId ? "지운 레시피" : e.needs ? "새 메뉴" : ""].filter(Boolean);
                return <MealButton key={e.id} data-testid="plan-entry" past={past} title={r?.title ?? e.title} sub={bits.join(" · ")} thumb={<EntryThumb recipe={r} title={e.title} needs={e.needs} />} onClick={() => setOpenId(e.id)} />;
              })}
              {list.length === 0 && (past ? <p className="py-2 text-callout text-ink-3">기록 없음</p> : (
                <button type="button" aria-label={`${weekdayName(d)} 식단 추가`} onClick={() => setPicking({ date: d, slot: "저녁" })}
                  className="flex min-h-16 w-full items-center justify-between pr-4 text-left text-callout text-ink-3 active:bg-surface-2">비어 있음<Plus size={20} aria-hidden /></button>
              ))}
            </DayRow>
          );
        })}
      </ul></Card>
      <BabyPlanRow entries={all.filter(isBabyEntry)} ahead={ahead.filter(isBabyEntry)} onOpen={() => setBabyOpen(true)} />

      {opened && (
        <EntrySheet e={opened} recipe={find(opened)} today={today} onClose={() => setOpenId(null)}
          onRecipe={(r) => { setOpenId(null); openRecipe(r.id); }}
          onMake={() => { setOpenId(null); openGenerate({ dish: opened.title, notes: opened.needs?.length ? `${opened.needs.join(", ").slice(0, 400)} 쓰기` : "", auto: true, servings: opened.servings, planId: opened.id }); }}
          onReplace={() => { setOpenId(null); setPicking({ date: opened.date, slot: opened.slot, servings: opened.servings, replace: opened }); }}
          onMore={() => { setOpenId(null); setPicking({ date: opened.date, slot: SLOTS.find((s) => !entries.some((e) => e.date === opened.date && e.slot === s)) ?? "저녁" }); }}
          onRemove={() => void remove(opened)} />
      )}
      {drafting && familyId && user && (
        <DraftWeekSheet days={days.filter((d) => d >= today)} taken={entries} ahead={ahead.filter((e) => !isBabyEntry(e))} find={find} recipes={recipes} fridge={fridge} staples={staples} today={today} onClose={() => setDrafting(false)}
          onSave={async (list) => {
            await addPlanEntries(familyId, user.uid, list);
            setDrafting(false);
            toast.show(`${list.length}끼를 식단에 넣었어요`, { kind: "done", raised: true });
          }} />
      )}
      {babyOpen && <BabyPlanScreen initialStart={start} onClose={() => setBabyOpen(false)} />}
      {picking && familyId && user && (
        <PickRecipeSheet at={picking} recipes={recipes} defaultServings={family?.profile.defaultServings ?? 2}
          onClose={() => setPicking(null)}
          onPick={async (r, slot, servings) => {
            try {
              await addPlanEntries(familyId, user.uid, [{ date: picking.date, slot, recipeId: r.id, title: r.title, servings }], picking.replace ? [picking.replace.id] : []);
              toast.show(`${dayWord(picking.date, today)} ${slot}에 ${josa(r.title, "을/를")} 넣었어요`, { kind: "done", raised: true });
              setPicking(null);
            } catch (err) { toast.show(`넣지 못했어요: ${writeErrorMessage(err)}`, { kind: "error", raised: true }); }
          }} />
      )}
      {shopOpen && familyId && user && (
        <PlanShoppingSheet rows={rows} until={end} onClose={() => setShopOpen(false)}
          onConfirm={async (items) => {
            const res = await addShoppingItems(familyId, user.uid, items, shopping);
            void normalizeKeysInBackground(familyId, "shopping_items", res.added);
            setShopOpen(false);
            toast.show(`장보기에 ${res.added.length + res.merged}개 담았어요${res.merged ? ` · ${res.merged}개는 양만 더함` : ""}`, { kind: "done", raised: true });
          }} />
      )}
    </FullScreen>
  );
}

/** 식단 한 줄을 눌렀을 때 할 수 있는 일 */
function EntrySheet({ e, recipe, today, onClose, onRecipe, onMake, onReplace, onMore, onRemove }: {
  e: PlanDoc; recipe?: RecipeDoc; today: string; onClose: () => void;
  onRecipe: (r: RecipeDoc) => void; onMake: () => void; onReplace: () => void; onMore: () => void; onRemove: () => void;
}) {
  const past = e.date < today;
  const title = recipe?.title ?? e.title;
  const row = "flex min-h-14 w-full items-center px-5 text-left text-body text-ink transition-colors active:bg-surface-2";
  return (
    <Sheet title={title} onClose={onClose} flush testId="plan-entry-sheet">
      <p className="px-5 pb-3 text-callout text-ink-3 tabular-nums">{dayWord(e.date, today)} {e.slot} · {e.servings}인분</p>
      <div className="px-5 pb-3">
        {recipe ? <Button block onClick={() => onRecipe(recipe)}>레시피 보기</Button>
          : !e.recipeId && !past ? <Button block ai onClick={onMake}>레시피 만들기</Button>
            : <p className="text-callout text-ink-3">{e.recipeId ? "지운 레시피예요" : "레시피가 없는 메뉴예요"}</p>}
      </div>
      <ul>
        {!past && <li className={rowLine + " before:left-5"}><button type="button" className={row} onClick={onReplace}>다른 메뉴로 바꾸기</button></li>}
        {!past && <li className={rowLine + " before:left-5"}><button type="button" className={row} onClick={onMore}>이 날에 하나 더 넣기</button></li>}
        <li className={rowLine + " before:left-5"}><button type="button" aria-label={`${weekdayName(e.date)} ${e.slot} ${title} 빼기`} className={`${row} text-danger`} onClick={onRemove}>식단에서 빼기</button></li>
      </ul>
    </Sheet>
  );
}

/** 날짜 하나에 넣을 레시피 고르기 */
function PickRecipeSheet({ at, recipes: saved, defaultServings, onClose, onPick }: {
  at: Picking; recipes: RecipeDoc[]; defaultServings: number; onClose: () => void;
  onPick: (r: { id: string; title: string }, slot: MealSlot, servings: number) => Promise<void>;
}) {
  const { date } = at;
  // 이유식은 어른 식단에 섞지 않는다
  const recipes = useMemo(() => saved.filter((r) => !isBabyRecipe(r.tags)), [saved]);
  const [slot, setSlot] = useState<MealSlot>(at.slot);
  const [servings, setServings] = useState(at.servings ?? defaultServings);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const { m, d } = dateParts(date);
  const typed = q.trim().slice(0, 40);
  const pick = async (r: { id: string; title: string }) => { setBusy(true); try { await onPick(r, slot, servings); } finally { setBusy(false); } };
  const shown = recipes.filter((r) => !q.trim() || r.title.includes(q.trim()) || r.ingredients.some((i) => i.name.includes(q.trim())));
  return (
    <Sheet title={`${m}월 ${d}일 ${weekdayName(date)}`} onClose={onClose} tall flush testId="plan-pick">
      <div className="space-y-3 px-5 pb-2 pt-1">
        <SegmentedControl label="끼니" value={slot} onChange={setSlot} options={SLOT_OPTIONS} />
        <div className="flex items-center justify-between gap-3">
          <span className="text-body text-ink">인분</span>
          <Stepper value={servings} onChange={setServings} />
        </div>
        <SearchField value={q} onChange={setQ} placeholder="찾거나 직접 적기 (예: 외식)" label="레시피 찾기" />
      </div>
      <GroupLabel>누르면 넣어요</GroupLabel>
      {typed && !shown.some((r) => r.title === typed) && (
        <button type="button" disabled={busy} data-testid="plan-pick-typed" onClick={() => void pick({ id: "", title: typed })}
          className="flex min-h-14 w-full items-center gap-3 px-5 py-2 text-left transition-colors active:bg-surface-2 disabled:opacity-50">
          <IconThumb><span className="text-callout font-semibold">{[...typed][0]}</span></IconThumb>
          <span className="min-w-0 flex-1"><span className="block truncate text-body text-ink">{typed}</span><span className="block text-caption text-ink-3">적은 그대로 넣기</span></span>
          <Plus size={20} aria-hidden className="shrink-0 text-ink-3" />
        </button>
      )}
      {recipes.length === 0
        ? typed ? null : <EmptyState icon={<CalendarDays size={28} />} title="저장한 레시피가 없어요" body="레시피 탭에서 먼저 만들어 주세요" className="py-8" />
        : (
          <ul>
            {shown.map((r) => {
              return (
                <li key={r.id} className={rowLineInset}>
                  <button type="button" disabled={busy} onClick={() => void pick(r)}
                    className="flex min-h-14 w-full items-center gap-3 px-5 py-2 text-left transition-colors active:bg-surface-2 disabled:opacity-50">
                    <EntryThumb recipe={r} title={r.title} />
                    <span className="min-w-0 flex-1 truncate text-body text-ink">{r.title}</span>
                    <Plus size={20} aria-hidden className="shrink-0 text-ink-3" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
    </Sheet>
  );
}

type Row = ReturnType<typeof planShopping>[number];

/** 식단의 부족한 재료 고르기. 장보기로 이미 채워진 것과 양을 비교할 수 없는 것은 기본으로 빼 둔다 */
function PlanShoppingSheet({ rows, until, onClose, onConfirm }: {
  rows: Row[]; until: string;
  onClose: () => void;
  onConfirm: (items: { name: string; key: string; qty: number | null; unit: Row["unit"]; recipeTitle?: string }[]) => Promise<void>;
}) {
  // 열려 있는 동안 냉장고·장보기가 바뀌어도 줄이 바뀌지 않게 처음 목록을 고정한다
  const [list] = useState(() => rows);
  const [checked, setChecked] = useState(() => list.map((r) => !r.covered && !r.unsure));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const n = checked.filter(Boolean).length;
  const { m, d } = dateParts(until);
  const why = (r: Row) => (r.need.recipes.length > 1 ? `${r.need.recipes[0]} 외 ${r.need.recipes.length - 1}` : r.need.recipes[0]);
  const note = (r: Row) => {
    if (r.covered) return "이미 장보기에 있어요";
    if (r.unsure) return `냉장고에 있음 · 양 확인 · ${why(r)}`;
    const home = r.match.status === "short" && r.match.have != null ? `집에 ${formatAmount({ qty: r.match.have, unit: r.unit })}` : "집에 없음";
    const listed = r.listed ? ` · 장보기에 ${formatAmount({ qty: r.listed, unit: r.unit })}` : "";
    return `${home}${listed} · ${why(r)}`;
  };
  return (
    <Sheet title="장보기에 담기" onClose={onClose} flush testId="plan-shopping-sheet"
      footer={<>
        {err && <p role="alert" className="mb-2 text-caption text-danger">{err}</p>}
        <Button block disabled={n === 0} loading={busy} onClick={async () => {
          setBusy(true); setErr(null);
          try {
            await onConfirm(list.filter((_, i) => checked[i]).map((r) => ({
              name: r.need.ingredient.name, key: r.need.ingredient.key, qty: r.qty, unit: r.unit, recipeTitle: r.need.recipes.join(", "),
            })));
          } catch (e) { setErr(writeErrorMessage(e)); setBusy(false); }
        }}>{busy ? "담는 중…" : `${n}개 담기`}</Button>
      </>}>
      <p className="px-5 pb-2 text-caption text-ink-3 tabular-nums">오늘부터 {m}월 {d}일까지 식단을 냉장고와 맞춰 봤어요 · 선택 재료와 늘 있는 양념은 뺐어요</p>
      <ul>
        {list.map((r, i) => (
          <li key={`${r.need.ingredient.key}-${r.unit}-${i}`} className={rowLine + " before:left-[60px]"} data-testid="plan-shopping-row">
            {/* 이름은 줄 전체(재료·집에 있는 양·살 양)에서 읽는다 */}
            <label className="flex min-h-14 cursor-pointer items-center gap-3 px-5 py-2">
              <Checkbox checked={checked[i]} onChange={(e) => setChecked((c) => c.map((v, j) => (j === i ? e.target.checked : v)))} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body text-ink">{r.need.ingredient.name}</span>
                <span className="mt-0.5 block truncate text-caption text-ink-3 tabular-nums">{note(r)}</span>
              </span>
              <span className="shrink-0 text-callout text-ink-2 tabular-nums" data-testid="plan-buy">{r.qty ? formatAmount({ qty: r.qty, unit: r.unit }) : ""}</span>
            </label>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** 레시피 상세 → 식단에 넣기 (오늘부터 7일 중 하루) */
export function AddToPlanSheet({ recipe, recipeId, servings: initialServings, onClose }: { recipe: { title: string }; recipeId: string; servings: number; onClose: () => void }) {
  const { familyId } = useFamily();
  const { user } = useAuth();
  const toast = useToast();
  const today = useDay();
  // 오늘부터 8일 (일요일에도 다음 주 일요일까지 고를 수 있게)
  const days = Array.from({ length: 8 }, (_, i) => addDays(today, i));
  const [picked, setDate] = useState(today);
  // 시트를 켜 둔 채 자정을 넘기면 어제가 골라져 있지 않게
  const date = picked < today ? today : picked;
  const [slot, setSlot] = useState<MealSlot>("저녁");
  const [servings, setServings] = useState(() => Math.min(20, Math.max(1, Math.round(initialServings))));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    if (!familyId || !user) return;
    setBusy(true); setErr(null);
    try {
      await addPlanEntry(familyId, user.uid, { date, slot, recipeId, title: recipe.title, servings });
      toast.show(`${dayWord(date, today)} ${slot} 식단에 넣었어요`, { kind: "done", raised: true });
      onClose();
    } catch (e) { setErr(writeErrorMessage(e)); setBusy(false); }
  };
  return (
    <Sheet title="식단에 넣기" onClose={onClose} testId="add-to-plan"
      footer={<>
        {err && <p role="alert" className="mb-2 text-caption text-danger">{err}</p>}
        <Button block loading={busy} onClick={() => void save()}>{busy ? "넣는 중…" : "식단에 넣기"}</Button>
      </>}>
      <p className="pb-3 text-callout text-ink-2">{recipe.title}</p>
      <SectionHeader title="날짜" first className="px-0! pt-0!" />
      <div className="flex flex-wrap gap-2">
        {days.map((d) => {
          const { m, d: dd } = dateParts(d);
          const word = dayWord(d, today);
          return <ChoiceChip key={d} on={date === d} onClick={() => setDate(d)} aria-label={`${word} ${m}월 ${dd}일`}>{word === "오늘" || word === "내일" ? word : `${WEEK[dateParts(d).w]} ${dd}일`}</ChoiceChip>;
        })}
      </div>
      <SectionHeader title="끼니" className="px-0! pt-6!" />
      <SegmentedControl label="끼니" value={slot} onChange={setSlot} options={SLOT_OPTIONS} />
      <div className="mt-5 flex items-center justify-between gap-3">
        <span className="text-body text-ink">인분</span>
        <Stepper value={servings} onChange={setServings} />
      </div>
    </Sheet>
  );
}

/** 뭐 먹지 탭: 오늘 식단 + 식단 입구. where="top"은 오늘 식단이 있을 때만, "bottom"은 없을 때만 그린다 */
export function PlanSection({ where = "any" }: { where?: "top" | "bottom" | "any" }) {
  const { familyId, family } = useFamily();
  const { openRecipe, openPlan } = useNav();
  const today = useDay();
  const { entries: all } = usePlan(familyId, today, 14);
  const { baby } = useBaby();
  const { recipes } = useRecipes(familyId);
  const find = useFinder(recipes, family?.profile.dislikes);
  const entries = all.filter((e) => !isBabyEntry(e));
  // 이유식은 시작한 뒤, 오늘 줘도 되는 것만
  const babyToday = baby?.startedAt ? all.find((e) => isBabyEntry(e) && e.date === today) : undefined;
  const babyRecipe = babyToday && baby && reviewBabyWeek(baby, [babyToday], today).get(today)?.stop === null ? babyRecipeById(babyToday.babyId) : undefined;
  const todays = entries.filter((e) => e.date === today);
  if (where === "top" && todays.length === 0) return null;
  if (where === "bottom" && todays.length > 0) return null;
  const later = entries.filter((e) => e.date > today).length;
  return (
    <section>
      <SectionHeader title="오늘 식단" first={where === "top"} right={todays.length > 0 ? <TextAction onClick={() => openPlan()}>식단 보기</TextAction> : undefined} />
      <Card className="mx-5 overflow-hidden">
        <ul>
          {todays.map((e) => {
            const r = find(e);
            return (
              <li key={e.id} className={rowLinePlain}>
                <button type="button" onClick={() => (r ? openRecipe(r.id) : openPlan())} data-testid="today-plan-row"
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-surface-2">
                  <EntryThumb recipe={r} title={e.title} needs={e.needs} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body text-ink">{r?.title ?? e.title}</span>
                    <span className="mt-0.5 block text-caption text-ink-3 tabular-nums">{e.slot} · {e.servings}인분</span>
                  </span>
                  <ChevronRight size={20} aria-hidden className="shrink-0 text-ink-3" />
                </button>
              </li>
            );
          })}
          {babyRecipe && (
            <li className={rowLinePlain}>
              <button type="button" onClick={() => openPlan()} data-testid="today-baby-row" className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-surface-2">
                <IconThumb><Baby size={20} /></IconThumb>
                <span className="min-w-0 flex-1"><span className="block truncate text-body text-ink">{babyRecipe.title}</span><span className="mt-0.5 block text-caption text-ink-3">이유식</span></span>
                <ChevronRight size={20} aria-hidden className="shrink-0 text-ink-3" />
              </button>
            </li>
          )}
          {todays.length === 0 && (
            <li className={rowLinePlain}>
              <button type="button" onClick={() => openPlan()} data-testid="open-plan"
                className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-surface-2">
                <IconThumb><CalendarDays size={20} /></IconThumb>
                <span className="min-w-0 flex-1">
                  <span className="block text-body text-ink">{entries.length ? "식단 보기" : "식단 짜기"}</span>
                  <span className="mt-0.5 block text-caption text-ink-3 tabular-nums">{later > 0 ? `앞으로 ${later}끼 정해 뒀어요` : "부족한 재료를 한 번에 장보기에 담아요"}</span>
                </span>
                <ChevronRight size={20} aria-hidden className="shrink-0 text-ink-3" />
              </button>
            </li>
          )}
        </ul>
      </Card>
    </section>
  );
}
