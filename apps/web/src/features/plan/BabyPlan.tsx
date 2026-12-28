import { useMemo, useState } from "react";
import { ArrowLeftRight, Baby, ChevronRight, Plus } from "lucide-react";
import {
  BABY_STAGES, STAGE_FROM, addDays, babyMealsPerDay, babyPausedBy, babyPlanFrom, babyRecipeById, babyStage, babyToConfirm, babyWeekMonotone, babyIronGap, draftBabyWeek, forStage, guessFood, monthDay, reviewBabyWeek, weekDays,
  type BabyDay, type BabyPlanNote, type BabyProfile, type BabyRecipe, type StageId,
} from "@cook/shared";
import { FullScreen } from "../../components/FullScreen";
import { Sheet } from "../../components/Sheet";
import { Banner } from "../../components/ui/Banner";
import { Button } from "../../components/ui/Button";
import { IconThumb } from "../../components/ui/FoodThumb";
import { IconButton } from "../../components/ui/IconButton";
import { Card, TextAction, rowLine } from "../../components/ui/Section";
import { formatDay } from "../../components/ui/Field";
import { useToast } from "../../components/ui/Toast";
import { useAuth } from "../../lib/auth";
import { useDay } from "../../lib/day";
import { useFamily } from "../../lib/family";
import { useNav } from "../../lib/nav";
import { settle, writeErrorMessage } from "../../lib/write";
import { RecipeSheet } from "../baby/BabyScreen";
import { useBaby } from "../baby/useBaby";
import { useFridge, type FridgeDoc } from "../fridge/useFridge";
import { josa } from "../recipes/FridgeCheck";
import { DayRow, MealButton, MealThumb, WeekNav, dayWord, weekdayName } from "./parts";
import { addPlanEntries, isBabyEntry, removePlanEntry, usePlan, type NewPlanEntry, type PlanDoc } from "./usePlan";

const stageLabel = (s: StageId) => BABY_STAGES.find((x) => x.id === s)!.label;
/** 쌀이 아닌 재료 그림 (고구마미음 → 고구마) */
function babyEmoji(r: BabyRecipe): string {
  const main = r.ingredients.find((i) => !i.strained && !/쌀|물|밥/.test(i.name));
  return main ? guessFood(main.name).emoji : "🥣";
}
const entryOf = (date: string, r: BabyRecipe): NewPlanEntry => ({ date, slot: "점심", recipeId: "", title: r.title, servings: 1, kind: "baby", babyId: r.id });
/** 한 줄 설명: 막힌 이유 → 처음 먹이는 재료 → 지켜보는 날 */
function noteText(n?: BabyPlanNote): string {
  if (!n) return "";
  if (n.stop) return n.stop;
  if (n.fresh) return `처음: ${n.fresh.name}${n.fresh.allergen ? " · 알레르기 살피기" : ""}`;
  return n.watch ? `${n.watch.name} 지켜보기 · ${n.watch.of}일 중 ${n.watch.day}일째` : "";
}

/** 식단 화면 맨 아래의 접힌 한 줄. 시작 전에는 이유식 화면으로, 시작한 뒤에는 한 주 이유식으로 */
export function BabyPlanRow({ entries, ahead, onOpen }: { /** 보고 있는 주 */ entries: PlanDoc[]; /** 오늘부터 그 주 끝까지: 새 재료 순서는 앞날까지 이어서 봐야 맞다 */ ahead: PlanDoc[]; onOpen: () => void }) {
  const { baby, today } = useBaby();
  const { openBaby } = useNav();
  const started = !!baby?.startedAt;
  const notes = started ? reviewBabyWeek(baby, ahead, today) : null;
  const wrong = !!notes && entries.some((e) => notes.get(e.date)?.stop);
  const now = entries.find((e) => e.date === today);
  const sub = !started ? "아직 시작 전 · 시작하면 여기에 나와요"
    : wrong ? "다시 볼 날이 있어요" : now ? `오늘 ${now.title}` : entries.some((e) => e.date >= today) ? `${new Set(entries.filter((e) => e.date >= today).map((e) => e.date)).size}일 정해 뒀어요` : "한 주 이유식 짜기";
  return (
    <Card className="mx-5 mt-3 overflow-hidden">
      <button type="button" data-testid="baby-plan-row" onClick={() => (started ? onOpen() : openBaby("today"))} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-surface-2">
        <IconThumb><Baby size={20} /></IconThumb>
        <span className="min-w-0 flex-1">
          <span className="block text-body text-ink">이유식</span>
          <span className={`mt-0.5 block truncate text-caption ${wrong ? "font-semibold text-danger" : "text-ink-3"}`}>{sub}</span>
        </span>
        <ChevronRight size={20} aria-hidden className="shrink-0 text-ink-3" />
      </button>
    </Card>
  );
}

/** 한 주 이유식 (전체화면). 이유식 표의 레시피만 쓰고, 새 재료는 한 번에 한 가지씩 */
export function BabyPlanScreen({ initialStart, onClose }: { initialStart: string; onClose: () => void }) {
  const { familyId } = useFamily();
  const { baby } = useBaby();
  if (!familyId || !baby?.startedAt) return null;
  return <Week baby={baby} familyId={familyId} initialStart={initialStart} onClose={onClose} />;
}

function Week({ baby, familyId, initialStart, onClose }: { baby: BabyProfile; familyId: string; initialStart: string; onClose: () => void }) {
  const { user } = useAuth();
  const { ctx, months } = useBaby();
  const { openBaby } = useNav();
  const { setTried } = useFamily();
  const toast = useToast();
  const today = useDay();
  const [start, setStart] = useState(initialStart);
  const { items: fridge } = useFridge(familyId);
  // 앞날의 새 재료 순서까지 보려면 오늘부터 보고 있는 주의 끝까지 필요하다
  const { entries: week, loading } = usePlan(familyId, start);
  const span = Math.max(1, Math.round((Date.parse(addDays(start, 6)) - Date.parse(today)) / 86_400_000) + 1);
  const { entries: aheadAll, loading: aheadLoading } = usePlan(familyId, today, span);
  const entries = useMemo(() => week.filter(isBabyEntry), [week]);
  const ahead = useMemo(() => aheadAll.filter(isBabyEntry), [aheadAll]);
  const notes = useMemo(() => reviewBabyWeek(baby, ahead, today), [baby, ahead, today]);
  /** old: 짜기를 열 때 그 날들에 있던 줄. 넣을 때 이것만 바꾼다 (그사이 다른 가족이 넣은 줄은 지우지 않는다) */
  const [draft, setDraft] = useState<{ dates: string[]; old: string[]; replace?: PlanDoc } | null>(null);
  const openDraft = (dates: string[], replace?: PlanDoc) => setDraft({ dates, replace, old: entries.filter((e) => dates.includes(e.date)).map((e) => e.id) });
  // 열어 둔 사이 다른 가족이 채운 날과 지난 날은 뺀다
  const draftDates = useMemo(() => (draft ? draft.dates.filter((d) => d >= today && !entries.some((e) => e.date === d && !draft.old.includes(e.id))) : []), [draft, entries, today]);
  const draftPlanned = useMemo(() => ahead.filter((e) => !draftDates.includes(e.date)), [ahead, draftDates]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [recipe, setRecipe] = useState<BabyRecipe | null>(null);
  const [staging, setStaging] = useState(false);
  const stage = babyStage(baby);
  const from = babyPlanFrom(baby, today);
  const days = weekDays(start);
  const wrong = days.filter((d) => entries.some((e) => e.date === d) && notes.get(d)?.stop);
  const blank = days.filter((d) => from && d >= from && !entries.some((e) => e.date === d));
  const confirm = babyToConfirm(baby, today);
  const iron = babyIronGap(baby, entries, today);
  const opened = entries.find((e) => e.id === openId);
  const fresh = opened ? notes.get(opened.date)?.fresh : null;
  const fail = (e: unknown) => toast.show(`저장하지 못했어요: ${writeErrorMessage(e)}`, { kind: "error", raised: true });

  // 줄 수 없게 된 날이 있으면 그날들부터 다시 짠다
  const footer = wrong.length > 0
    ? <Button block disabled={aheadLoading} onClick={() => openDraft(wrong)}>안 맞는 {wrong.length}일 다시 짜기</Button>
    : blank.length > 0 ? <Button block disabled={loading || aheadLoading} variant={entries.length ? "secondary" : "primary"} data-testid="baby-plan-draft-open" onClick={() => openDraft(blank)}>{entries.length ? "빈 날 채우기" : "한 주 이유식 짜기"}</Button> : undefined;

  return (
    <FullScreen title="이유식 식단" onClose={onClose} canvas footer={footer}>
      <WeekNav start={start} today={today} onChange={setStart} />
      <div className="flex items-center justify-between gap-3 px-5 pb-3">
        <p className="text-callout text-ink-2" data-testid="baby-stage">{stageLabel(stage)} · {babyMealsPerDay(stage, months)}</p>
        <TextAction onClick={() => setStaging(true)}>단계 바꾸기</TextAction>
      </div>
      {!from ? <Banner kind="warning" className="mx-5 mb-3">만 4개월이 되는 {formatDay(monthDay(baby.birth, 4))}부터 짤 수 있어요</Banner>
        : confirm ? <Banner kind="warning" className="mx-5 mb-3" action={{ label: "적기", onClick: () => openBaby("today") }}>{josa(confirm, "은/는")} 괜찮았나요? 적어야 다음 재료로 넘어가요</Banner>
          : !baby.stage && months >= STAGE_FROM.mid ? <Banner kind="info" onCanvas className="mx-5 mb-3" action={{ label: "고르기", onClick: () => setStaging(true) }}>아직 단계를 고르지 않아 초기로 짜요. {months}개월이면 지금 먹이는 단계를 골라 주세요</Banner>
          : iron === "ask" ? <Banner kind="warning" className="mx-5 mb-3">고기에 반응이 있었어요. 철분을 어떤 음식으로 채울지 소아청소년과에 물어봐 주세요</Banner>
            : iron ? <Banner kind="info" onCanvas className="mx-5 mb-3" action={{ label: "재료 보기", onClick: () => openBaby("foods") }}>고기·생선·달걀이 없는 날이 있어요. 6개월부터는 날마다 먹이는 게 좋아요</Banner> : null}
      <Card className="mx-5 overflow-hidden"><ul>
        {days.map((d) => {
          // 가족 둘이 함께 짜면 하루에 두 줄이 생길 수 있다: 숨기지 않고 모두 보여 준다
          const list = entries.filter((x) => x.date === d);
          const n = notes.get(d);
          return (
            <DayRow key={d} date={d} today={today}>
              {list.length ? list.map((e) => {
                const r = babyRecipeById(e.babyId);
                return <MealButton key={e.id} data-testid="baby-plan-entry" past={d < today} title={e.title} sub={noteText(n)} tone={n?.stop ? "danger" : "plain"} thumb={<MealThumb emoji={r ? babyEmoji(r) : null} title={e.title} />} onClick={() => setOpenId(e.id)} />;
              }) : from && d >= from ? <button type="button" aria-label={`${weekdayName(d)} 이유식 추가`} disabled={loading || aheadLoading} onClick={() => openDraft([d])} className="flex min-h-16 w-full items-center justify-between pr-4 text-left text-callout text-ink-3 active:bg-surface-2">비어 있음<Plus size={20} aria-hidden /></button>
                  : <p className="py-2 text-callout text-ink-3">{d < today ? "기록 없음" : "시작 전"}</p>}
            </DayRow>
          );
        })}
      </ul></Card>
      <p className="px-5 pt-3 text-caption text-ink-3">새 재료는 한 가지씩, 며칠 지켜보고 넘어가요. 아기마다 달라서 걱정되면 소아청소년과에 먼저 물어봐요 <button type="button" onClick={() => openBaby("guide")} className="font-semibold text-ink-2 active:opacity-60">기준과 출처</button></p>

      {opened && (
        <Sheet title={opened.title} onClose={() => setOpenId(null)} flush testId="baby-plan-entry-sheet">
          <p className={`px-5 pb-3 text-callout ${notes.get(opened.date)?.stop ? "font-semibold text-danger" : "text-ink-3"}`}>{[dayWord(opened.date, today), noteText(notes.get(opened.date))].filter(Boolean).join(" · ")}</p>
          <div className="flex flex-col gap-2 px-5 pb-3">
            {babyRecipeById(opened.babyId) && <Button block onClick={() => { setRecipe(forStage(babyRecipeById(opened.babyId)!, stage)); setOpenId(null); }}>만드는 법 보기</Button>}
            {opened.date === today && fresh && !baby.tried[fresh.id] && (
              <Button block variant="secondary" data-testid="baby-plan-tried" onClick={() => {
                void settle(setTried(fresh.id, { name: fresh.name, firstAt: today, result: "watching" })).then(() => { toast.show(`${josa(fresh.name, "을/를")} 오늘부터 지켜봐요`, { kind: "done", raised: true }); setOpenId(null); }).catch(fail);
              }}>오늘 {fresh.name} 처음 먹였어요</Button>
            )}
          </div>
          <ul>
            {opened.date >= today && from && <li className={rowLine + " before:left-5"}><button type="button" className="flex min-h-14 w-full items-center px-5 text-left text-body text-ink active:bg-surface-2" onClick={() => { openDraft([opened.date], opened); setOpenId(null); }}>다른 것으로 바꾸기</button></li>}
            <li className={rowLine + " before:left-5"}><button type="button" className="flex min-h-14 w-full items-center px-5 text-left text-body text-danger active:bg-surface-2" onClick={() => { setOpenId(null); void removePlanEntry(familyId, opened.id).then(() => toast.show(`${dayWord(opened.date, today)} 이유식에서 뺐어요`, { raised: true })).catch(fail); }}>식단에서 빼기</button></li>
          </ul>
        </Sheet>
      )}
      {recipe && ctx && <RecipeSheet r={recipe} ctx={ctx} months={months} onClose={() => setRecipe(null)} />}
      {staging && <StageSheet stage={stage} months={months} onClose={() => setStaging(false)} />}
      {draft && user && (
        <BabyDraftSheet baby={baby} dates={draftDates} asked={draft.dates.filter((d) => d >= today).length} planned={draftPlanned} avoid={draft.replace} fridge={fridge} today={today} onClose={() => setDraft(null)}
          onSave={async (list) => {
            const old = entries.filter((e) => draft.old.includes(e.id) && list.some((x) => x.date === e.date)).map((e) => e.id);
            await addPlanEntries(familyId, user.uid, list, old);
            setDraft(null);
            toast.show(`이유식 ${list.length}일을 넣었어요`, { kind: "done", raised: true });
          }} />
      )}
    </FullScreen>
  );
}

function BabyDraftSheet({ baby, dates, asked, planned, avoid, fridge, today, onClose, onSave }: {
  baby: BabyProfile; dates: string[]; /** 처음에 짜 달라고 한 날 수 */ asked: number; planned: PlanDoc[]; avoid?: PlanDoc; fridge: FridgeDoc[]; today: string; onClose: () => void; onSave: (list: NewPlanEntry[]) => Promise<void>;
}) {
  const [rejected, setRejected] = useState<Record<string, string[]>>(() => (avoid?.babyId ? { [avoid.date]: [avoid.babyId] } : {}));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const live = useMemo(() => draftBabyWeek(baby, dates, { today, fridge, planned, rejected }), [baby, dates, today, fridge, planned, rejected]);
  /** 저장하는 동안에는 방금 넣은 줄 때문에 목록이 비어 보이지 않게 누르기 전 것을 보여 준다 */
  const [held, setHeld] = useState<{ list: BabyDay[]; days: number } | null>(null);
  const list = held?.list ?? live, open = held?.days ?? dates.length;
  const paused = babyPausedBy(baby, today);
  const swap = (date: string, id: string) => setRejected((x) => {
    const no = [...(x[date] ?? []), id];
    // 한 바퀴 돌았으면 처음부터 다시
    const next = draftBabyWeek(baby, dates, { today, fridge, planned, rejected: { ...x, [date]: no } }).find((d) => d.date === date);
    return { ...x, [date]: next && no.includes(next.recipe.id) ? [id] : no };
  });
  const save = async () => {
    setBusy(true); setErr(null); setHeld({ list, days: open });
    try { await onSave(list.map((d) => entryOf(d.date, d.recipe))); } catch (e) { setErr(writeErrorMessage(e)); setBusy(false); setHeld(null); }
  };
  return (
    <Sheet title="이유식, 이렇게 짜 봤어요" onClose={onClose} tall flush testId="baby-draft"
      footer={<>
        {err && <p role="alert" className="mb-2 text-caption text-danger">{err}</p>}
        <Button block loading={busy} disabled={list.length === 0} onClick={() => void save()}>{busy ? "넣는 중…" : "식단에 넣기"}</Button>
      </>}>
      <p className="px-5 pb-3 text-caption text-ink-3">새 재료는 한 번에 한 가지예요. 기분과 몸 상태가 좋은 날에 시작해요</p>
      {babyWeekMonotone(baby, list) && <p className="px-5 pb-3 text-caption text-ink-2" data-testid="baby-draft-few">먹여 본 재료를 이유식 화면에 적어 두면 더 다양하게 짤 수 있어요</p>}
      {open < asked && <p className="px-5 pb-3 text-caption text-ink-2">그사이 다른 가족이 정한 날은 빼고 짰어요</p>}
      {list.length > 0 && list.length < open && <p className="px-5 pb-3 text-caption text-ink-2">{open - list.length}일은 지금 줄 수 있는 메뉴가 없어 비워 둬요</p>}
      {list.length === 0 && open > 0 && <p className="px-5 py-8 text-center text-callout text-ink-3">{paused
        ? `${paused}에 반응이 있어서 며칠은 새 재료를 쉬어요. 먹여 본 재료로 만들 수 있는 메뉴가 아직 없어요`
        : "지금 줄 수 있는 메뉴가 없어요. 이유식 화면에서 단계와 먹여 본 재료를 확인해 주세요"}</p>}
      <ul className="border-line not-empty:border-y">
        {list.map((d) => (
          <DayRow key={d.date} date={d.date} today="">
            <div data-testid="baby-draft-row" className="flex min-h-[72px] items-center gap-3 py-2 pr-2">
              <MealThumb emoji={babyEmoji(d.recipe)} title={d.recipe.title} />
              <span className="min-w-0 flex-1"><span className="block truncate text-body font-semibold text-ink">{d.recipe.title}</span>
                <span className={`mt-0.5 block truncate text-caption tabular-nums ${d.fresh ? "font-semibold text-accent" : "text-ink-3"}`}>{noteText({ ...d, stop: null })}</span></span>
              {d.swappable && <IconButton aria-label={`${weekdayName(d.date)} 다른 것으로`} disabled={busy} onClick={() => swap(d.date, d.recipe.id)}><ArrowLeftRight size={20} className="text-accent" /></IconButton>}
            </div>
          </DayRow>
        ))}
      </ul>
    </Sheet>
  );
}

/** 단계는 앱이 넘기지 않고 부모가 고른다. 아직 이른 단계는 고를 수 없다 */
function StageSheet({ stage, months, onClose }: { stage: StageId; months: number; onClose: () => void }) {
  const { saveBaby } = useFamily();
  const toast = useToast();
  return (
    <Sheet title="이유식 단계" onClose={onClose} flush testId="baby-stage-sheet">
      <ul>
        {BABY_STAGES.map((s) => {
          const early = months < STAGE_FROM[s.id];
          return (
            <li key={s.id} className={rowLine + " before:left-5"}>
              <button type="button" disabled={early} aria-pressed={s.id === stage} className="flex min-h-16 w-full items-center gap-3 px-5 py-2 text-left active:bg-surface-2 disabled:opacity-50"
                onClick={() => { void settle(saveBaby({ stage: s.id })).then(() => { toast.show(`${josa(s.label, "으로/로")} 바꿨어요`, { kind: "done", raised: true }); onClose(); }).catch((e) => toast.show(writeErrorMessage(e), { kind: "error", raised: true })); }}>
                <span className="min-w-0 flex-1"><span className="block text-body font-semibold text-ink">{s.label}</span><span className="block text-caption text-ink-3">{early ? `${STAGE_FROM[s.id]}개월부터 고를 수 있어요` : s.summary}</span></span>
                {s.id === stage && <span className="text-callout font-semibold text-accent">지금</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="px-5 pt-3 text-caption text-ink-3">이미 넣어 둔 식단은 그대로예요. 바꾼 단계로 다시 짜려면 그날을 눌러 바꿔요</p>
    </Sheet>
  );
}
