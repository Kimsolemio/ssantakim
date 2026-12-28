import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { cellKey, byCell, daysUntil, draftWeek, fridgeLeftFor, pickableCount, provisionalKey, type MealSlot, type MenuSuggestion, type PlanCell, type WeekOptions } from "@cook/shared";
import { AiNotice } from "../../components/AiNotice";
import { Sheet } from "../../components/Sheet";
import { AiProgress } from "../../components/ui/Ai";
import { Banner } from "../../components/ui/Banner";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Stepper } from "../../components/ui/Stepper";
import { SwitchRow } from "../../components/ui/Toggle";
import { useToast } from "../../components/ui/Toast";
import { ApiError, callWorker, workerConfigured } from "../../lib/api";
import { useFamily } from "../../lib/family";
import { writeErrorMessage } from "../../lib/write";
import type { FridgeDoc } from "../fridge/useFridge";
import { josa } from "../recipes/FridgeCheck";
import type { RecipeDoc } from "../recipes/useRecipes";
import { DayRow, EntryThumb, MealThumb, WEEK, dateParts, nameEmoji, weekdayName } from "./parts";
import { SLOTS, type NewPlanEntry, type PlanDoc } from "./usePlan";

type Assigned = { recipeId: string } | { idea: MenuSuggestion } | null;
const SLOT_OPTIONS = SLOTS.map((s) => ({ value: s, label: s }));
/** 한 번에 AI에게 받을 수 있는 메뉴 수 (서버 /suggest 의 한도) */
const MAX_IDEAS = 7;

/** 한 주 식단 짜기: 먹을 날 고르기 → 저장한 레시피로 채우기(AI 없음) → 모자란 날만 AI 한 번 → 보고 바꾸기 → 넣기 */
export function DraftWeekSheet({ days, taken, ahead, find, recipes, fridge, staples, today, onClose, onSave }: {
  /** 보고 있는 주에서 오늘부터의 날 */
  days: string[];
  /** 이 주에 이미 있는 식단 */
  taken: PlanDoc[];
  /** 오늘부터 이 주 끝까지의 식단 (냉장고에서 먼저 쓴다) */
  ahead: PlanDoc[];
  find: (e: PlanDoc) => RecipeDoc | undefined;
  recipes: RecipeDoc[]; fridge: FridgeDoc[]; staples: string[]; today: string;
  onClose: () => void; onSave: (list: NewPlanEntry[]) => Promise<void>;
}) {
  const { family } = useFamily();
  const toast = useToast();
  const profile = family?.profile ?? null;
  const [slot, setSlot] = useState<MealSlot>("저녁");
  const [off, setOff] = useState<string[]>([]);
  const [servings, setServings] = useState(profile?.defaultServings ?? 2);
  const [mix, setMix] = useState(true);
  const [picks, setPicks] = useState<Record<string, Assigned> | null>(null);
  const [ideas, setIdeas] = useState<MenuSuggestion[]>([]);
  const [rejected, setRejected] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** AI에게 물어봤는가 (빈 날이 남았을 때 까닭을 맞게 적으려고) */
  const [asked, setAsked] = useState(false);
  /** 저장하는 동안에는 방금 넣은 줄이 "그사이 정해졌어요"로 보이지 않게 누르기 전 것을 본다 */
  const [frozen, setFrozen] = useState<PlanDoc[] | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const full = (d: string) => taken.some((e) => e.date === d && e.slot === slot);
  const cells: PlanCell[] = days.filter((d) => !full(d) && !off.includes(d)).map((date) => ({ date, slot }));
  const opts = useMemo((): WeekOptions => ({
    servings, staples, today, dislikes: profile?.dislikes ?? [],
    planned: ahead.flatMap((e) => { const recipe = find(e); return recipe ? [{ date: e.date, slot: e.slot, recipe, servings: e.servings }] : []; }),
  }), [servings, staples, today, profile, ahead, find]);
  const usable = useMemo(() => pickableCount(recipes, opts), [recipes, opts]);
  const short = Math.max(0, cells.length - usable);
  const askAi = mix && workerConfigured && short > 0;

  const build = async () => {
    setErr(null);
    const first = draftWeek(cells, recipes, fridge, opts);
    const next: Record<string, Assigned> = Object.fromEntries(first.map((x) => [cellKey(x), x.recipe ? { recipeId: x.recipe.id } : null]));
    const empty = first.filter((x) => !x.recipe);
    let got: MenuSuggestion[] = [];
    setAsked(askAi && empty.length > 0);
    if (askAi && empty.length) {
      setBusy(true);
      abort.current = new AbortController();
      try {
        // 저장한 레시피가 이미 쓰기로 한 것과, 비어 있는 첫날 전에 기한이 지나는 것은 빼고 묻는다
        const meals = [...(opts.planned ?? []), ...first.flatMap((x) => (x.recipe ? [{ recipe: x.recipe, servings }] : []))];
        const left = fridgeLeftFor(empty[0].date, meals, fridge, opts).map((f) => ({ f, d: daysUntil(f.expiresAt) })).sort((a, b) => (a.d ?? 9999) - (b.d ?? 9999));
        const items = left.slice(0, 200)
          .map(({ f, d }) => ({ name: f.name, qty: f.qty, unit: f.unit, daysLeft: d, estimated: f.expiresEstimated === true, location: f.location }));
        const titles = [...first.flatMap((x) => (x.recipe ? [x.recipe.title] : [])), ...ahead.map((e) => e.title)].slice(0, 30);
        const r = await callWorker<{ suggestions: MenuSuggestion[] }>("/suggest", {
          items, servings, profile, avoid: titles, recent: [], mood: "한 주 식단: 서로 다른 재료와 조리법으로", count: Math.min(MAX_IDEAS, empty.length + 1),
        }, abort.current.signal);
        const known = new Set(titles.map(provisionalKey));
        // 기한이 먼저 오는 재료를 쓰는 메뉴를 앞날에
        const due = (s: MenuSuggestion) => Math.min(9999, ...left.flatMap(({ f, d }) => (d != null && s.uses.includes(f.name) ? [d] : [])));
        got = r.suggestions.filter((s) => !known.has(provisionalKey(s.title))).sort((a, b) => due(a) - due(b));
        empty.forEach((c, i) => { if (got[i]) next[cellKey(c)] = { idea: got[i] }; });
      } catch (e) {
        if (abort.current?.signal.aborted) { setBusy(false); return; }
        setErr(`새 메뉴를 받지 못했어요. ${e instanceof ApiError ? e.message : "잠시 뒤 다시 해 주세요"}`);
      }
      setBusy(false);
    }
    setIdeas(got); setRejected({}); setPicks(next);
  };

  // 지금 고른 대로 다시 셈한다 (앞날에 쓴 재료를 빼고 살 것을 적으려고)
  const order = useMemo(() => (picks ? Object.keys(picks).map((k) => { const [date, s] = k.split("|"); return { date, slot: s as MealSlot }; }).sort(byCell) : []), [picks]);
  // 짜 놓고 보는 사이 다른 가족이 채운 칸과 자정을 넘겨 지난 날은 넣지 않는다 (두 번 들어가거나 어제 식단이 생기지 않게)
  const goneBy = useMemo(() => new Map<string, string>(order.flatMap((c): [string, string][] => {
    const e = (frozen ?? taken).find((x) => x.date === c.date && x.slot === c.slot);
    return e ? [[cellKey(c), `그사이 정해졌어요 · ${find(e)?.title ?? e.title}`]] : c.date < today ? [[cellKey(c), "지난 날이라 넣지 않아요"]] : [];
  })), [order, frozen, taken, find, today]);
  const fixedOf = (p: Record<string, Assigned>, except?: string) => Object.fromEntries(Object.entries(p).flatMap(([k, a]) => (a && "recipeId" in a && k !== except && !goneBy.has(k) ? [[k, a.recipeId]] : [])));
  const shown = useMemo(() => {
    if (!picks) return [];
    const fixed = fixedOf(picks);
    const calc = new Map(draftWeek(order.filter((c) => fixed[cellKey(c)]), recipes, fridge, { ...opts, fixed }).map((x) => [cellKey(x), x]));
    return order.map((c) => ({ c, key: cellKey(c), a: goneBy.has(cellKey(c)) ? null : picks[cellKey(c)], row: calc.get(cellKey(c)), gone: goneBy.get(cellKey(c)) }));
  }, [picks, order, recipes, fridge, opts, goneBy]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 그 날만 다른 것으로: 저장한 레시피에서 다음 것, 없으면 받아 둔 새 메뉴, 한 바퀴 돌면 처음부터 */
  const swap = (key: string) => {
    if (!picks) return;
    const cur = picks[key];
    const curId = cur ? ("recipeId" in cur ? cur.recipeId : cur.idea.title) : "";
    const next = (no: string[]): Assigned => {
      const fixed = fixedOf(picks, key);
      const c = order.find((x) => cellKey(x) === key)!;
      const hit = draftWeek([...order.filter((x) => fixed[cellKey(x)]), c], recipes, fridge, { ...opts, fixed, rejected: { [key]: no } }).find((x) => cellKey(x) === key)?.recipe;
      if (hit) return { recipeId: hit.id };
      const used = new Set(Object.values(picks).flatMap((a) => (a && "idea" in a ? [a.idea.title] : [])));
      const idea = ideas.find((s) => !used.has(s.title) && !no.includes(s.title));
      return idea ? { idea } : null;
    };
    const no = [...(rejected[key] ?? []), curId].filter(Boolean);
    const again = next(no);
    const to = again ?? next([curId]);
    if (!to) { toast.show("바꿀 메뉴가 더 없어요. 레시피를 더 저장하면 고를 수 있어요", { raised: true }); return; }
    setRejected((x) => ({ ...x, [key]: again ? no : [curId] }));
    setPicks({ ...picks, [key]: to });
  };

  const save = async () => {
    const list = shown.flatMap(({ c, a }): NewPlanEntry[] => {
      if (!a) return [];
      if ("idea" in a) return [{ ...c, recipeId: "", title: a.idea.title, servings, needs: [...new Set([...a.idea.uses, ...a.idea.missing])].map((n) => n.slice(0, 40)).slice(0, 30) }];
      const r = recipes.find((x) => x.id === a.recipeId);
      return r ? [{ ...c, recipeId: r.id, title: r.title, servings }] : [];
    });
    setBusy(true); setErr(null); setFrozen(taken);
    try { await onSave(list); } catch (e) { setErr(writeErrorMessage(e)); setBusy(false); setFrozen(null); }
  };

  if (picks) {
    const n = shown.filter((x) => x.a).length;
    return (
      <Sheet title="이렇게 짜 봤어요" onClose={onClose} tall flush testId="plan-draft"
        footer={<>
          {err && <Banner kind="danger" className="mb-3">{err}</Banner>}
          <Button block loading={busy} disabled={n === 0} onClick={() => void save()}>{busy ? "넣는 중…" : n ? "식단에 넣기" : "넣을 메뉴가 없어요"}</Button>
          <Button variant="ghost" size="md" block className="mt-1" disabled={busy} onClick={() => { setPicks(null); setErr(null); }}>날 다시 고르기</Button>
        </>}>
        <p className="px-5 pb-3 text-caption text-ink-3">마음에 안 드는 날은 오른쪽 단추로 바꿔요</p>
        <ul className="border-y border-line">
          {shown.map(({ c, key, a, row, gone }) => {
            const recipe = a && "recipeId" in a ? recipes.find((r) => r.id === a.recipeId) : undefined;
            const idea = a && "idea" in a ? a.idea : undefined;
            const title = recipe?.title ?? idea?.title;
            const missing = idea ? idea.missing : row?.missing ?? [];
            const soon = row?.expiring[0]?.name;
            const buy = missing.length ? `살 것: ${missing.join(", ")}` : "";
            const sub = idea ? ["새 메뉴", buy].filter(Boolean).join(" · ") : buy || (soon ? `기한 가까운 ${josa(soon, "을/를")} 써요` : "재료가 다 있어요");
            return (
              <DayRow key={key} date={c.date} today="">
                <div data-testid="plan-draft-row" className="flex min-h-[72px] items-center gap-3 py-2 pr-2">
                  {title ? <>
                    {recipe ? <EntryThumb recipe={recipe} title={title} /> : <MealThumb emoji={ideaEmoji(idea!)} title={title} />}
                    <span className="min-w-0 flex-1"><span className="block truncate text-body font-semibold text-ink">{title}</span>
                      <span className={`mt-0.5 block truncate text-caption ${!idea && !buy ? "text-success" : "text-ink-3"}`}>{sub}</span></span>
                  </> : <span className="min-w-0 flex-1 text-callout text-ink-3">{gone ?? `비워 둘게요 · ${asked ? "어울리는 새 메뉴를 더 받지 못했어요" : "저장한 레시피가 모자라요"}`}</span>}
                  {!gone && <IconButton aria-label={`${weekdayName(c.date)} 다른 메뉴로`} disabled={busy} onClick={() => swap(key)}><ArrowLeftRight size={20} className="text-accent" /></IconButton>}
                </div>
              </DayRow>
            );
          })}
        </ul>
      </Sheet>
    );
  }

  return (
    <Sheet title="한 주 식단 짜기" onClose={onClose} testId="plan-setup" confirmClose={busy ? "메뉴를 고르는 중이에요. 그만둘까요? (이미 쓴 AI 사용량은 돌아오지 않을 수 있어요)" : null}
      footer={busy ? <AiProgress size="sm" messages={["냉장고를 둘러보는 중…", "새 메뉴를 고르는 중…"]} onCancel={() => abort.current?.abort()} /> : <>
        {askAi && <AiNotice what="냉장고 목록과 가족 취향" kind="fridge" className="mb-3" />}
        <Button block ai={askAi} disabled={cells.length === 0 || (usable === 0 && !askAi)} onClick={() => void build()}>{cells.length === 0 ? "먹을 날을 골라 주세요" : usable === 0 && !askAi ? "저장한 레시피가 없어요" : `${cells.length}일 ${slot} 짜기`}</Button>
      </>}>
      <h3 className="text-headline text-ink">집에서 먹는 날</h3>
      <p className="mt-0.5 text-caption text-ink-3">안 먹는 날은 눌러서 빼요</p>
      <div className="mt-3 grid grid-cols-7 gap-1.5">
        {Array.from({ length: 7 - days.length }, (_, i) => <span key={`x${i}`} aria-hidden />)}
        {days.map((d) => {
          const { m, d: dd, w } = dateParts(d);
          const has = full(d), on = !has && !off.includes(d);
          return (
            <button key={d} type="button" aria-pressed={on} disabled={has || busy} aria-label={`${weekdayName(d)} ${m}월 ${dd}일${has ? ", 이미 있음" : ""}`}
              onClick={() => setOff((l) => (on ? [...l, d] : l.filter((x) => x !== d)))}
              className={`flex h-[60px] flex-col items-center justify-center rounded-control transition-colors ${on ? "bg-accent text-on-accent" : has ? "bg-surface-2 text-ink-disabled" : "border border-line-strong bg-surface text-ink-2"}`}>
              <span className="text-callout font-semibold">{WEEK[w]}</span><span className="text-caption tabular-nums">{has ? "있음" : dd}</span>
            </button>
          );
        })}
      </div>
      <h3 className="mb-3 mt-6 text-headline text-ink">끼니</h3>
      <SegmentedControl label="끼니" value={slot} onChange={setSlot} options={SLOT_OPTIONS} />
      <div className="mt-5 flex min-h-14 items-center justify-between gap-3">
        <span className="text-body text-ink">인분</span>
        <Stepper value={servings} onChange={setServings} />
      </div>
      {workerConfigured && <SwitchRow title="새 메뉴도 섞기" sub={short > 0 ? `저장한 레시피로 모자란 ${short}일에 AI가 골라요` : "지금은 저장한 레시피로 충분해요"} checked={mix} onChange={setMix} disabled={busy} />}
    </Sheet>
  );
}

const ideaEmoji = (s: MenuSuggestion) => nameEmoji([s.title, ...s.uses, ...s.missing]);
