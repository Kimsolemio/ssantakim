import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Baby, ChevronRight, CircleAlert, ExternalLink, Settings2, ShoppingBasket } from "lucide-react";
import {
  ALLERGENS, BABY_FOODS, BABY_RECIPES, BABY_STAGES, EMERGENCY, FOOD_CAUTIONS, FREEZE_DAYS, KIND_LABEL, MEASURES, MEASURE_TIPS, PREP, PRINCIPLES,
  REACTION_SIGNS, READY_CHECKS, REVIEW_NOTES, SAFETY, SEASONINGS, SOUP_TIPS, STORAGE,
  amountOf, babyRecipeDraft, babyRecipeReady, checkBabyFood, checkBabyRecipe, daysBetween, daysUntil, findBabyFood, formatAmount, guessFood, localDate, markTried, matchIngredients, monthDay,
  provisionalKey, rankRecipesByFridge, watchSpan,
  type BabyContext, type BabyFood, type BabyProfile, type BabyRecipe, type BabyRecipeKind, type BabyStatus, type BabyVerdict, type MenuSuggestion, type TriedFood,
} from "@cook/shared";
import { FullScreen } from "../../components/FullScreen";
import { Sheet } from "../../components/Sheet";
import { AiNotice } from "../../components/AiNotice";
import { AiProgress } from "../../components/ui/Ai";
import { Badge } from "../../components/ui/Badge";
import { Banner } from "../../components/ui/Banner";
import { Button } from "../../components/ui/Button";
import { FilterChip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { SearchField, formatDay } from "../../components/ui/Field";
import { FoodThumb } from "../../components/ui/FoodThumb";
import { IconButton } from "../../components/ui/IconButton";
import { Card, GroupLabel, SectionHeader, rowLine, rowLinePlain } from "../../components/ui/Section";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Checkbox } from "../../components/ui/Toggle";
import { useToast } from "../../components/ui/Toast";
import { ApiError, callWorker, workerConfigured } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useFamily } from "../../lib/family";
import { useNav, type BabyTab } from "../../lib/nav";
import { normalizeKeysInBackground } from "../../lib/normalize";
import { settle, writeErrorMessage } from "../../lib/write";
import { useFridge, type FridgeDoc } from "../fridge/useFridge";
import { itemLook } from "../fridge/FridgeVisual";
import { josa } from "../recipes/FridgeCheck";
import { createRecipe, useRecipes } from "../recipes/useRecipes";
import { addShoppingItems, useShopping } from "../shopping/useShopping";
import { BabySetupSheet } from "./BabySetupSheet";
import { useBaby } from "./useBaby";

const TONE: Record<BabyStatus, "success" | "neutral" | "warning" | "danger"> = { ok: "success", new: "success", later: "neutral", limit: "warning", stop: "danger", unknown: "warning" };
/** 이유식에서 늘 있다고 보는 것 */
const HOME = ["쌀", "물", "밥", "진밥", "분유물"];
const emojiOf = (name: string) => guessFood(name).emoji;

function StatusBadge({ v }: { v: BabyVerdict }) {
  return <Badge tone={TONE[v.status]}>{v.status === "new" ? "처음" : v.label}</Badge>;
}

export function BabyScreen({ initialTab, onClose }: { initialTab: BabyTab; onClose: () => void }) {
  const { baby, months, ctx, stage } = useBaby();
  const [tab, setTab] = useState<BabyTab>(initialTab);
  const [setup, setSetup] = useState(false);
  const title = baby?.name ? `${baby.name} 이유식` : "이유식";
  return (
    <FullScreen title={title} onClose={onClose} canvas
      right={baby ? <IconButton aria-label="이유식 세팅" onClick={() => setSetup(true)}><Settings2 size={22} /></IconButton> : undefined}>
      {!baby || !ctx ? (
        <EmptyState icon={<Baby size={28} />} title="이유식 세팅을 시작해요" body="태어난 날을 적으면 개월 수에 맞는 재료, 양, 레시피를 냉장고와 맞춰 보여 줘요">
          <Button size="md" data-testid="baby-start" onClick={() => setSetup(true)}>세팅하기</Button>
        </EmptyState>
      ) : (
        <>
          <div className="px-5 pb-3 pt-1">
            <p className="text-callout text-ink-2 tabular-nums" data-testid="baby-age">생후 {months}개월{stage ? ` · ${stage.label} 이유식` : months > 15 ? " · 유아식" : ""}</p>
            <SegmentedControl role="tab" label="이유식" className="mt-3" value={tab} onChange={setTab}
              options={[{ value: "today", label: "오늘" }, { value: "foods", label: "재료" }, { value: "recipes", label: "레시피" }, { value: "guide", label: "안내" }]} />
          </div>
          {tab === "today" && <TodayPane baby={baby} months={months} ctx={ctx} onClose={onClose} goFoods={() => setTab("foods")} />}
          {tab === "foods" && <FoodsPane baby={baby} months={months} ctx={ctx} />}
          {tab === "recipes" && <RecipesPane months={months} ctx={ctx} />}
          {tab === "guide" && <GuidePane months={months} />}
        </>
      )}
      {setup && <BabySetupSheet baby={baby} onClose={() => setSetup(false)} />}
    </FullScreen>
  );
}

// ───────────────────────── 오늘

type PaneProps = { baby: BabyProfile; months: number; ctx: BabyContext };
type Fit = { recipe: BabyRecipe & { cookedLog: []; fresh: string[] }; missing: string[]; have: number; needed: number; expiring: string[] };

/** 지금 냉장고로 되는 이유식: 월령·알레르기를 통과한 자료 레시피만 */
function useFits(fridge: FridgeDoc[], ctx: BabyContext, months: number): Fit[] {
  return useMemo(() => {
    const kinds: BabyRecipeKind[] = months >= 16 ? ["toddler", "done"] : months >= 13 ? ["done", "late"] : months >= 10 ? ["late", "mid"] : months >= 7 ? ["mid", "early"] : ["early"];
    const list = BABY_RECIPES.filter((r) => kinds.includes(r.kind)).map((r) => ({ r, c: checkBabyRecipe(r, ctx) })).filter((x) => babyRecipeReady(x.c, months))
      .map(({ r, c }) => ({ ...r, cookedLog: [] as [], fresh: c.fresh.map((x) => x.name) }));
    // 처음 먹이는 재료가 적은 것 먼저 (두 가지 이상이면 뒤로), 그다음 지금 단계 레시피
    const newness = (x: { recipe: { fresh: string[] } }) => Math.max(0, x.recipe.fresh.length - 1);
    return rankRecipesByFridge(list, fridge, { staples: HOME, maxMissing: 2 })
      .sort((a, b) => newness(a) - newness(b) || Number(b.recipe.kind === kinds[0]) - Number(a.recipe.kind === kinds[0]) || b.score - a.score);
  }, [fridge, ctx, months]);
}

function TodayPane({ baby, months, ctx, onClose, goFoods }: PaneProps & { onClose: () => void; goFoods: () => void }) {
  const { familyId, saveBaby, setTried } = useFamily();
  const { items: fridge, loading } = useFridge(familyId);
  const toast = useToast();
  const today = localDate();
  const amount = amountOf(months);
  const fits = useFits(fridge, ctx, months);
  const [open, setOpen] = useState<BabyRecipe | null>(null);
  const [food, setFood] = useState<BabyFood | null>(null);
  const watching = Object.entries(baby.tried).filter(([, t]) => t.result === "watching").sort((a, b) => b[1].firstAt.localeCompare(a[1].firstAt));
  // 다음에 먹여 볼 재료: 지금 되는 것 중 냉장고에 있는 것 먼저, 그다음 이른 월령 순
  const next = useMemo(() => {
    const have = new Set(fridge.map((f) => findBabyFood(f.name)?.id).filter(Boolean));
    return BABY_FOODS.filter((f) => !f.derived && !f.limit && !baby.tried[f.id] && checkBabyFood(f.name, ctx).status === "new")
      .map((f) => ({ f, inFridge: have.has(f.id) }))
      .sort((a, b) => Number(b.inFridge) - Number(a.inFridge) || a.f.from - b.f.from).slice(0, 8);
  }, [fridge, baby.tried, ctx]);
  const say = (e: unknown) => toast.show(`저장하지 못했어요: ${writeErrorMessage(e)}`, { kind: "error" });
  const mark = (id: string, t: TriedFood, result: TriedFood["result"]) => {
    void settle(setTried(id, markTried(t, result, today))).then(() => {
      if (result === "bad") toast.show(`${josa(t.name, "을/를")} 막아 뒀어요. ${EMERGENCY}`, { kind: "error" });
      else toast.show(`${t.name} 기록했어요`, { kind: "done" });
    }).catch(say);
  };

  return (
    <div data-testid="baby-today">
      {months < 4 && <Banner kind="warning" className="mx-5" title="아직 이유식을 시작하지 않아요">4개월이 되는 {formatDay(monthDay(baby.birth, 4))}부터 준비 신호를 보고 시작해요</Banner>}
      {amount && (
        <Card className="mx-5 p-4">
          <p className="text-caption font-semibold text-ink-3">하루에 이만큼</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3">
            {[["이유식", amount.meals], ["수유", `${amount.feeds}, 한 번 ${amount.feedMl}`], ["굳기", amount.form], ["재료", amount.foods]].map(([k, v]) => (
              <div key={k}><dt className="text-caption text-ink-3">{k}</dt><dd className="mt-0.5 text-callout font-semibold text-ink tabular-nums">{v}</dd></div>
            ))}
          </dl>
          <p className="mt-3 text-caption text-ink-3">아이마다 달라요. 양을 맞추기보다 배부르다는 신호를 먼저 봐요</p>
        </Card>
      )}
      {!baby.startedAt && months >= 4 && months < 13 && (
        <ReadyCard months={months} onStart={() => void settle(saveBaby({ startedAt: today, stage: "early" })).then(() => toast.show("오늘부터 이유식 시작이에요", { kind: "done" })).catch(say)} />
      )}

      {watching.length > 0 && (
        <section>
          <SectionHeader title="지켜보는 재료" />
          <Card className="mx-5 overflow-hidden"><ul>
            {watching.map(([id, t]) => {
              const days = watchSpan(findBabyFood(t.name), baby.startedAt, t.firstAt, baby.birth);
              const n = daysBetween(t.firstAt, today) + 1;
              return (
                <li key={id} data-testid="watching" className={`${rowLinePlain} px-4 py-3`}>
                  <div className="flex items-center gap-3">
                    <FoodThumb emoji={emojiOf(t.name)} />
                    <span className="min-w-0 flex-1"><span className="block truncate text-body text-ink">{t.name}</span>
                      <span className="block text-caption text-ink-3 tabular-nums">{n > days ? `${days}일 지켜봤어요` : `${days}일 중 ${n}일째`}</span></span>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button size="md" variant="secondary" className="flex-1 px-2" onClick={() => mark(id, t, "ok")}>괜찮았어요</Button>
                    <Button size="md" variant="destructive" className="flex-1 px-2" onClick={() => mark(id, t, "bad")}>이상 반응</Button>
                  </div>
                </li>
              );
            })}
          </ul></Card>
          <p className="px-5 pt-2 text-caption text-ink-3">{REACTION_SIGNS.join(", ")}가 있는지 봐요. {EMERGENCY}</p>
        </section>
      )}

      {watching.length === 0 && next.length > 0 && months >= 4 && (
        <section>
          <SectionHeader title="다음에 먹여 볼 재료" right={<button type="button" onClick={goFoods} className="-my-2.5 -mr-2 h-11 px-2 text-callout font-semibold text-accent">모두 보기</button>} />
          <p className="-mt-2 px-5 pb-3 text-caption text-ink-3">한 번에 한 가지만, 며칠 지켜보고 다음으로 넘어가요</p>
          <div className="flex gap-2 overflow-x-auto px-5 [scrollbar-width:none]">
            {next.map(({ f, inFridge }) => (
              <button key={f.id} type="button" data-testid="next-food" onClick={() => setFood(f)} className="flex w-[88px] shrink-0 flex-col items-center gap-1 rounded-card bg-surface px-2 pb-2.5 pt-3 active:bg-surface-2">
                <FoodThumb emoji={emojiOf(f.name)} size="lg" />
                <span className="w-full truncate text-center text-callout font-semibold text-ink">{f.name}</span>
                <span className="text-caption text-ink-3">{inFridge ? "냉장고에 있음" : `${f.from}개월~`}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {months >= 4 && (
        <>
          <section>
            <SectionHeader title="지금 냉장고로 돼요" />
            {loading ? null : fits.length === 0 ? <p className="px-5 text-callout text-ink-3">냉장고 재료로 바로 되는 이유식이 아직 없어요. 레시피 칸에서 골라 장보기에 담을 수 있어요</p> : (
              <Card className="mx-5 overflow-hidden"><ul>
                {fits.slice(0, 5).map((x) => <RecipeRow key={x.recipe.id} r={x.recipe} onClick={() => setOpen(x.recipe)} testId="baby-fit"
                  sub={<>{x.missing.length ? <span className="text-ink-3">없는 것: {x.missing.join(", ")}</span> : <span className="text-success">재료가 다 있어요</span>}
                    {x.recipe.fresh.length > 0 && <span className="text-ink-3"> · 처음: {x.recipe.fresh.join(", ")}</span>}</>} />)}
              </ul></Card>
            )}
          </section>
          <AiSuggest fridge={fridge} ctx={ctx} onClose={onClose} />
        </>
      )}
      {open && <RecipeSheet r={open} ctx={ctx} months={months} onClose={() => setOpen(null)} />}
      {food && <FoodSheet food={food} baby={baby} ctx={ctx} months={months} onClose={() => setFood(null)} />}
    </div>
  );
}

function ReadyCard({ months, onStart }: { months: number; onStart: () => void }) {
  const [on, setOn] = useState<boolean[]>(() => READY_CHECKS.map(() => false));
  const all = on.every(Boolean);
  return (
    <section>
      <SectionHeader title="시작해도 될까요" />
      <Card className="mx-5 p-4">
        <p className="text-caption text-ink-3">{months < 6 ? "보통 6개월쯤, 빠르면 4개월부터 신호를 보고 시작해요" : "6개월이 넘었어요. 신호가 보이면 늦추지 말고 시작해요"}</p>
        <ul className="mt-1">
          {READY_CHECKS.map((c, i) => (
            <li key={c}><label className="flex min-h-11 items-center gap-3 text-body text-ink">
              <Checkbox checked={on[i]} onChange={(e) => setOn((l) => l.map((x, j) => (j === i ? e.target.checked : x)))} />{c}</label></li>
          ))}
        </ul>
        <Button block size="md" className="mt-3" data-testid="baby-begin" disabled={!all} onClick={onStart}>{all ? "오늘부터 시작" : "모두 확인하면 시작할 수 있어요"}</Button>
        <p className="mt-3 text-caption text-ink-3">첫날은 쌀미음 1작은술, 오전 10시쯤이 좋아요</p>
      </Card>
    </section>
  );
}

function RecipeRow({ r, sub, badge, onClick, testId }: { r: BabyRecipe; sub: ReactNode; badge?: ReactNode; onClick: () => void; testId?: string }) {
  return (
    <li className={rowLinePlain}>
      <button type="button" data-testid={testId} onClick={onClick} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-surface-2">
        <span className="min-w-0 flex-1"><span className="block truncate text-headline text-ink">{r.title}</span><span className="mt-0.5 block truncate text-caption">{sub}</span></span>
        {badge}
        <ChevronRight size={20} aria-hidden className="shrink-0 text-ink-3" />
      </button>
    </li>
  );
}

function AiSuggest({ fridge, ctx, onClose }: { fridge: FridgeDoc[]; ctx: BabyContext; onClose: () => void }) {
  const { openGenerate } = useNav();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [list, setList] = useState<MenuSuggestion[] | null>(null);
  const [dropped, setDropped] = useState(0);
  const shown = useRef<string[]>([]);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const run = async () => {
    setBusy(true); setErr(null);
    abort.current = new AbortController();
    const items = fridge.map((f) => ({ f, d: daysUntil(f.expiresAt) })).filter((x) => x.d == null || x.d >= 0).sort((a, b) => (a.d ?? 9999) - (b.d ?? 9999))
      .filter((x) => ["ok", "new"].includes(checkBabyFood(x.f.name, ctx).status))
      .slice(0, 100).map(({ f, d }) => ({ name: f.name, qty: f.qty, unit: f.unit, daysLeft: d, estimated: f.expiresEstimated === true, location: f.location }));
    try {
      const r = await callWorker<{ suggestions: MenuSuggestion[]; dropped: number }>("/suggest", { items, servings: 1, count: 4, avoid: shown.current.slice(-20), baby: ctx }, abort.current.signal);
      shown.current.push(...r.suggestions.map((s) => s.title));
      setList(r.suggestions); setDropped(r.dropped);
      if (!r.suggestions.length) setErr("규칙에 맞는 메뉴를 찾지 못했어요. 냉장고 재료를 더 채우거나 레시피 칸에서 골라 주세요");
    } catch (e) {
      if (!abort.current?.signal.aborted) setErr(e instanceof ApiError ? e.message : "추천을 받지 못했어요");
    } finally { setBusy(false); }
  };
  const make = (s: MenuSuggestion) => {
    onClose();
    openGenerate({ dish: s.title, notes: [s.uses.length ? `냉장고에 있는 ${s.uses.join(", ")} 쓰기` : "", s.missing.length ? `더 살 것은 ${s.missing.join(", ")} 정도` : ""].filter(Boolean).join(". "), auto: true, servings: 1, baby: true });
  };
  return (
    <section>
      <SectionHeader title="AI 추천" />
      <div className="px-5">
        {busy ? <AiProgress size="sm" messages={["개월 수에 맞는 재료를 고르는 중…", "이유식 메뉴를 고르는 중…"]} onCancel={() => abort.current?.abort()} />
          : <>
            {list?.map((s) => (
              <div key={s.title} data-testid="baby-suggest" className="mb-3 rounded-card bg-surface p-4">
                <p className="text-title2 text-ink">{s.title}</p>
                {s.reason && <p className="mt-1 text-callout text-ink-2">{s.reason}</p>}
                <p className="mt-2 text-caption text-ink-3">{[s.uses.length ? `냉장고 ${s.uses.join(", ")}` : "", s.missing.length ? `살 것 ${s.missing.join(", ")}` : ""].filter(Boolean).join(" · ")}</p>
                <Button variant="secondary" size="md" block className="mt-3" onClick={() => make(s)}>레시피 만들기</Button>
              </div>
            ))}
            {dropped > 0 && !!list?.length && <p className="pb-3 text-caption text-ink-3">개월 수나 알레르기에 안 맞는 메뉴 {dropped}개는 뺐어요</p>}
            <Button block ai size="md" disabled={!workerConfigured} onClick={() => void run()}>{list ? "다른 메뉴 추천받기" : "냉장고로 이유식 추천받기"}</Button>
            <AiNotice what="먹일 수 있는 냉장고 재료와 개월 수, 알레르기, 먹어 본 재료" kind="fridge" className="mt-3" />
          </>}
        {err && !busy && <Banner kind="danger" className="mt-3">{err}</Banner>}
      </div>
    </section>
  );
}

// ───────────────────────── 재료

function FoodsPane({ baby, months, ctx }: PaneProps) {
  const { familyId } = useFamily();
  const { items: fridge } = useFridge(familyId);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<BabyFood | null>(null);
  const s = provisionalKey(q);
  const hits = s ? BABY_FOODS.filter((f) => [f.name, ...f.aliases].some((n) => provisionalKey(n).includes(s))) : [];
  const direct = s ? checkBabyFood(q, ctx) : null;
  const names = [...new Set(fridge.map((f) => f.name))];
  const order: Record<BabyStatus, number> = { ok: 0, new: 1, limit: 2, later: 3, unknown: 4, stop: 5 };
  const mine = names.map((name) => ({ name, v: checkBabyFood(name, ctx), look: itemLook(fridge.find((f) => f.name === name)!).emoji })).sort((a, b) => order[a.v.status] - order[b.v.status]);
  const groups = [...new Set(BABY_FOODS.map((f) => f.from))].sort((a, b) => a - b);
  /** 배지가 다 말하지 못하는 것만 한 줄로 */
  const hint = (v: BabyVerdict) => (v.food?.unsure ? "책 접힌 곳이라 개월 수 확인 필요" : v.status === "later" ? v.food?.note : v.status === "ok" || v.status === "new" ? undefined : v.reason);
  const row = (key: string, name: string, emoji: string, v: BabyVerdict, sub?: string) => (
    <li key={key} className={rowLinePlain}>
      <button type="button" data-testid="baby-food" disabled={!v.food} onClick={() => v.food && setOpen(v.food)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-surface-2">
        <FoodThumb emoji={emoji} />
        <span className="min-w-0 flex-1"><span className="block truncate text-body text-ink">{name}</span>{sub && <span className="block truncate text-caption text-ink-3">{sub}</span>}</span>
        {v.food && baby.tried[v.food.id]?.result === "watching" ? <Badge tone="warning">지켜보는 중</Badge> : <StatusBadge v={v} />}
      </button>
    </li>
  );
  return (
    <div data-testid="baby-foods">
      <SearchField onCanvas className="mx-5" value={q} onChange={setQ} placeholder="이거 먹여도 돼요? (예: 새우, 꿀)" label="재료 검색" />
      {s ? (
        <div className="pt-4">
          {hits.length === 0 && direct && <Banner kind={direct.status === "stop" ? "danger" : "warning"} className="mx-5" title={`${q.trim()}: ${direct.label}`}>{direct.reason}</Banner>}
          {hits.length > 0 && <Card className="mx-5 overflow-hidden"><ul>{hits.slice(0, 30).map((f) => row(f.id, f.name, emojiOf(f.name), checkBabyFood(f.name, ctx), f.aliases.slice(0, 3).join(", ")))}</ul></Card>}
        </div>
      ) : (
        <>
          {mine.length > 0 && (
            <>
              <GroupLabel>우리 냉장고</GroupLabel>
              <Card className="mx-5 overflow-hidden"><ul>{mine.map((m) => row(m.name, m.name, m.look, m.v, hint(m.v)))}</ul></Card>
            </>
          )}
          {groups.map((g) => (
            <section key={g}>
              <GroupLabel>{g}개월부터{g === months ? " · 이번 달" : ""}</GroupLabel>
              <Card className="mx-5 overflow-hidden"><ul>{BABY_FOODS.filter((f) => f.from === g && f.id !== "water").map((f) => { const v = checkBabyFood(f.name, ctx); return row(f.id, f.name, emojiOf(f.name), v, hint(v)); })}</ul></Card>
            </section>
          ))}
        </>
      )}
      {open && <FoodSheet food={open} baby={baby} ctx={ctx} months={months} onClose={() => setOpen(null)} />}
    </div>
  );
}

function FoodSheet({ food, baby, ctx, months, onClose }: PaneProps & { food: BabyFood; onClose: () => void }) {
  const { setTried } = useFamily();
  const toast = useToast();
  const today = localDate();
  const v = checkBabyFood(food.name, ctx);
  const t = baby.tried[food.id];
  const prep = PREP.find((p) => p.foodId === food.id);
  const others = Object.entries(baby.tried).filter(([id, x]) => id !== food.id && x.result === "watching");
  const save = (x: TriedFood | null, msg: string) => void settle(setTried(food.id, x)).then(() => { toast.show(msg, { kind: "done" }); onClose(); }).catch((e) => toast.show(writeErrorMessage(e), { kind: "error" }));
  const start = () => {
    save({ name: food.name, firstAt: today, result: "watching" }, `${food.name}: ${watchSpan(food, baby.startedAt, today, baby.birth)}일 동안 지켜봐요`);
  };
  const canStart = v.status === "new" || v.status === "limit";
  return (
    <Sheet title={food.name} testId="food-sheet" onClose={onClose} footer={
      t ? (
        <div className="flex gap-2">
          {t.result !== "ok" && <Button size="md" variant="secondary" className="flex-1 px-2" onClick={() => save(markTried(t, "ok", today), "괜찮았다고 적었어요")}>괜찮았어요</Button>}
          {t.result !== "bad" && <Button size="md" variant="destructive" className="flex-1 px-2" onClick={() => save(markTried(t, "bad", today), "앞으로 막아 둘게요")}>이상 반응</Button>}
          <Button size="md" variant="ghost" className="px-3" onClick={() => save(null, "기록을 지웠어요")}>기록 지우기</Button>
        </div>
      ) : canStart ? (
        <div className="flex gap-2">
          <Button size="md" className="flex-1 px-2" data-testid="food-try" onClick={start}>오늘 처음 먹였어요</Button>
          <Button size="md" variant="secondary" className="px-3" onClick={() => save({ name: food.name, firstAt: today, result: "ok" }, "먹어 본 재료로 적었어요")}>이미 먹어 봤어요</Button>
        </div>
      ) : undefined
    }>
      <div className="flex flex-col gap-3 pb-2">
        <div className="flex flex-wrap items-center gap-2"><StatusBadge v={v} /><Badge>{food.group}</Badge>{food.allergens.length > 0 && <Badge tone="warning">알레르기 주의: {food.allergens.map((a) => ALLERGENS[a]).join(", ")}</Badge>}</div>
        <p className="text-body text-ink">{v.reason}</p>
        {food.choke && <Banner kind="warning" title="목 막힘 주의">{food.choke}</Banner>}
        {food.note && food.note !== v.reason && <p className="text-callout text-ink-2">{food.note}</p>}
        {food.bookAllergy && <p className="text-callout text-ink-2">책: {food.bookAllergy}. 앱은 알레르기로 적어 두면 개월 수와 상관없이 막아요</p>}
        {food.unsure && <Banner kind="warning" title="확인 필요">{food.unsure}</Banner>}
        {prep && (
          <div>
            <p className="pb-1 text-caption font-semibold text-ink-3">단계별 손질</p>
            <ul>{BABY_STAGES.map((st) => <li key={st.id} className={`flex gap-3 py-1.5 text-callout ${months >= st.from && months <= st.to ? "font-semibold text-ink" : "text-ink-2"}`}><span className="w-12 shrink-0 text-ink-3">{st.label}</span><span>{prep.steps[st.id]}</span></li>)}</ul>
          </div>
        )}
        {!t && canStart && others.length > 0 && <Banner kind="warning" title={`${josa(others.map(([, x]) => x.name).join(", "), "을/를")} 지켜보는 중이에요`}>새 재료를 같이 시작하면 반응이 생겼을 때 무엇 때문인지 알기 어려워요</Banner>}
        {t && <p className="text-caption text-ink-3">{formatDay(t.firstAt)}에 처음 먹였어요 · {t.result === "ok" ? "괜찮았음" : t.result === "bad" ? "이상 반응" : "지켜보는 중"}</p>}
        <p className="text-caption text-ink-3">책 {food.page}쪽{food.aliases.length ? ` · ${food.aliases.slice(0, 6).join(", ")}` : ""}</p>
      </div>
    </Sheet>
  );
}

// ───────────────────────── 레시피

function RecipesPane({ months, ctx }: { months: number; ctx: BabyContext }) {
  type F = "ready" | BabyRecipeKind;
  const [filter, setFilter] = useState<F>("ready");
  const [open, setOpen] = useState<BabyRecipe | null>(null);
  const all = useMemo(() => BABY_RECIPES.map((r) => ({ r, c: checkBabyRecipe(r, ctx) })), [ctx]);
  const list = filter === "ready" ? all.filter((x) => babyRecipeReady(x.c, months)) : all.filter((x) => x.r.kind === filter);
  return (
    <div data-testid="baby-recipes">
      <div className="flex gap-2 overflow-x-auto px-5 pb-3 [scrollbar-width:none]">
        <FilterChip on={filter === "ready"} onClick={() => setFilter("ready")}>지금 돼요</FilterChip>
        {(Object.keys(KIND_LABEL) as BabyRecipeKind[]).map((k) => <FilterChip key={k} on={filter === k} onClick={() => setFilter(k)}>{KIND_LABEL[k]}</FilterChip>)}
      </div>
      {list.length === 0 ? <p className="px-5 py-8 text-center text-callout text-ink-3">지금 되는 레시피가 아직 없어요</p> : (
        <Card className="mx-5 overflow-hidden"><ul>
          {list.map(({ r, c }) => {
            const stop = c.blockers.find((b) => b.verdict.status === "stop");
            const badge = stop ? <Badge tone="danger">{stop.verdict.label}</Badge> : months < c.from ? <Badge>{c.from}개월부터</Badge> : c.limit.length > 0 ? <Badge tone="warning">간 확인</Badge> : c.fresh.length > 1 ? <Badge tone="warning">새 재료 {c.fresh.length}</Badge> : <Badge tone="success">돼요</Badge>;
            return <RecipeRow key={r.id} r={r} testId="baby-recipe" badge={badge} onClick={() => setOpen(r)} sub={<span className="text-ink-3">{r.ingredients.filter((i) => i.name !== "물").map((i) => i.name).join(", ")}</span>} />;
          })}
        </ul></Card>
      )}
      {open && <RecipeSheet r={open} ctx={ctx} months={months} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function RecipeSheet({ r, ctx, months, onClose }: { r: BabyRecipe; ctx: BabyContext; months: number; onClose: () => void }) {
  const { familyId } = useFamily();
  const { user } = useAuth();
  const { items: fridge } = useFridge(familyId);
  const { items: shopping } = useShopping(familyId);
  const { recipes } = useRecipes(familyId);
  const { openRecipe, closeBaby } = useNav();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const c = checkBabyRecipe(r, ctx);
  const matches = matchIngredients(r.ingredients, fridge, { staples: HOME });
  const lacking = matches.filter((m) => (m.status === "missing" || m.status === "short") && !m.ingredient.optional);
  const saved = recipes.find((x) => x.title === r.title && x.tags.includes("이유식"));
  const doing = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast.show(writeErrorMessage(e), { kind: "error" }); } finally { setBusy(false); } };
  const save = () => doing(async () => {
    if (!familyId || !user) return;
    const id = await createRecipe(familyId, user.uid, babyRecipeDraft(r));
    toast.show(`${josa(r.title, "을/를")} 내 레시피에 넣었어요`, { kind: "done", action: { label: "열기", onClick: () => { closeBaby(); openRecipe(id); } } });
  });
  const shop = () => doing(async () => {
    if (!familyId || !user) return;
    const res = await addShoppingItems(familyId, user.uid, lacking.map((m) => ({ name: m.ingredient.name, key: m.ingredient.key, qty: m.ingredient.qty, unit: m.ingredient.unit, recipeTitle: r.title })), shopping);
    void normalizeKeysInBackground(familyId, "shopping_items", res.added);
    toast.show(`장보기에 ${lacking.length}개 담았어요`, { kind: "done" });
  });
  return (
    <Sheet title={r.title} testId="baby-recipe-sheet" onClose={onClose} footer={
      <div className="flex gap-2">
        {lacking.length > 0 && <Button size="md" variant="secondary" className="flex-1 px-2" disabled={busy} icon={<ShoppingBasket size={18} aria-hidden />} onClick={() => void shop()}>없는 것 담기</Button>}
        {saved ? <Button size="md" className="flex-1 px-2" onClick={() => { closeBaby(); openRecipe(saved.id); }}>내 레시피에서 열기</Button>
          : <Button size="md" className="flex-1 px-2" loading={busy} data-testid="baby-save" onClick={() => void save()}>내 레시피에 저장</Button>}
      </div>
    }>
      <div className="flex flex-col gap-4 pb-2">
        <p className="text-caption text-ink-3 tabular-nums">{KIND_LABEL[r.kind]} · {c.from}개월부터 · 책 {r.page}쪽</p>
        {c.blockers.length > 0 && <Banner kind={c.blockers.some((b) => b.verdict.status === "stop") ? "danger" : "warning"} title={months < c.from ? `${c.from}개월부터 먹여요` : "지금은 먹이지 않아요"}>{c.blockers.map((b) => `${b.name}: ${b.verdict.label}`).join(", ")}</Banner>}
        {c.blockers.length === 0 && months < c.from && <Banner kind="warning" title={`${c.from}개월부터 먹여요`} />}
        {c.skip.length > 0 && <Banner kind="warning" title="이 재료는 빼고 만들어요">{c.skip.map((b) => `${b.name}(${b.verdict.label})`).join(", ")}</Banner>}
        {c.limit.length > 0 && <Banner kind="warning" title="되도록 적게 쓰거나 빼요">{c.limit.map((b) => b.name).join(", ")}. {months < 24 ? "두 돌 전에는 간을 하지 않아도 괜찮아요" : "간은 어른보다 훨씬 약하게 해요"}</Banner>}
        {c.fresh.length > 1 && c.blockers.length === 0 && <Banner kind="info" title={`처음 먹이는 재료가 ${c.fresh.length}가지예요`}>{c.fresh.map((x) => x.name).join(", ")}. 한 가지씩 먼저 먹여 본 뒤에 섞어요</Banner>}
        <section>
          <h3 className="pb-1 text-headline text-ink">재료</h3>
          <ul>{matches.map((m, i) => {
            const v = checkBabyFood(m.ingredient.name, ctx);
            const st = m.status === "always" ? "" : m.status === "staple" ? "늘 있음" : m.status === "missing" ? "없음" : m.status === "short" ? "부족" : "있음";
            const src = r.ingredients[i];
            return (
              <li key={i} className={`${rowLine} before:left-0 flex min-h-11 items-center gap-2 py-1.5`}>
                <span className="min-w-0 flex-1 text-body text-ink">{m.ingredient.name}{src.optional && <span className="text-caption text-ink-3"> 빼도 돼요</span>}{src.strained && <span className="text-caption text-ink-3"> 우려서 건져요</span>}</span>
                {(v.status === "later" && !src.strained) || v.status === "stop" ? <Badge tone={v.status === "stop" ? "danger" : "warning"}>{v.label}</Badge> : null}
                <span className="shrink-0 text-callout text-ink-2 tabular-nums">{fmt(m.ingredient.qty, m.ingredient.unit) || m.ingredient.note}</span>
                <span className={`w-10 shrink-0 text-right text-caption ${st === "없음" || st === "부족" ? "text-warning" : "text-success"}`}>{st}</span>
              </li>
            );
          })}</ul>
        </section>
        <section>
          <h3 className="pb-1 text-headline text-ink">만드는 법</h3>
          <ol className="flex flex-col gap-3">{r.steps.map((s, i) => <li key={i} className="flex gap-3 text-body text-ink"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-callout font-semibold tabular-nums">{i + 1}</span><span className="min-w-0 pt-0.5">{s}</span></li>)}</ol>
        </section>
        {(r.tip || r.unsure) && <p className="text-callout text-ink-2">{[r.tip, r.unsure].filter(Boolean).join(" ")}</p>}
      </div>
    </Sheet>
  );
}
/** 2/3컵, 1/2작은술처럼 책의 분수 그대로 */
function fmt(q: number | null, unit: string): string {
  if (q == null) return "";
  const fr: [number, string][] = [[0.333, "1/3"], [0.667, "2/3"], [0.5, "1/2"]];
  const whole = Math.floor(q), rest = q - whole;
  const f = fr.find(([n]) => Math.abs(n - rest) < 0.01);
  return f && unit !== "g" ? `${whole ? `${whole}과 ` : ""}${f[1]}${unit}` : formatAmount({ qty: q, unit: unit as "g" });
}

// ───────────────────────── 안내

function Fold({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group mx-5 mb-3 overflow-hidden rounded-card bg-surface">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 text-headline text-ink [&::-webkit-details-marker]:hidden"><span className="flex-1">{title}</span><ChevronRight size={20} aria-hidden className="shrink-0 text-ink-3 transition-transform group-open:rotate-90" /></summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}
const Items = ({ list }: { list: { title: string; text: ReactNode }[] }) => (
  <ul className="flex flex-col gap-4">{list.map((x) => <li key={x.title}><p className="text-callout font-semibold text-ink">{x.title}</p><p className="mt-0.5 text-callout text-ink-2">{x.text}</p></li>)}</ul>
);

function GuidePane({ months }: { months: number }) {
  return (
    <div data-testid="baby-guide">
      <Fold title="앱이 먼저 지키는 안전 기준" open>
        <ul className="flex flex-col gap-4">{SAFETY.map((x) => <li key={x.title}><p className="flex gap-1.5 text-callout font-semibold text-ink"><CircleAlert size={18} aria-hidden className="mt-0.5 shrink-0 text-warning" />{x.title}</p><p className="mt-0.5 text-callout text-ink-2">{x.text}</p>
          <p className="mt-1 text-caption text-ink-3">{x.url ? <a href={x.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent">{x.source}<ExternalLink size={12} aria-hidden /></a> : x.source}</p></li>)}</ul>
        <p className="mt-4 rounded-control bg-danger-soft px-3 py-2 text-callout text-danger">{EMERGENCY}</p>
      </Fold>
      <Fold title="시작과 먹이는 법"><Items list={PRINCIPLES} /></Fold>
      {BABY_STAGES.map((s) => (
        <Fold key={s.id} title={`${s.label} ${s.from}~${s.to}개월`} open={months >= s.from && months <= s.to}>
          <p className="pb-3 text-callout text-ink-2">{s.summary}</p>
          {s.amounts.map((a) => <p key={a.months} className="border-t border-line py-2 text-callout text-ink tabular-nums"><b className="font-semibold">{a.months}</b> 이유식 {a.meals} · 수유 {a.feeds}, 한 번 {a.feedMl}<span className="block text-caption text-ink-3">{a.form} · {a.foods}</span></p>)}
          <div className="pt-3"><Items list={s.points} /></div>
        </Fold>
      ))}
      <Fold title="재료 손질표">
        {PREP.map((p) => <div key={p.food} className="border-t border-line py-3 first:border-0 first:pt-0"><p className="text-callout font-semibold text-ink">{p.food} <span className="font-normal text-ink-3">{p.from}개월부터</span></p>
          <ul>{BABY_STAGES.map((s) => <li key={s.id} className="flex gap-3 pt-1 text-callout text-ink-2"><span className="w-12 shrink-0 text-ink-3">{s.label}</span><span>{p.steps[s.id]}</span></li>)}</ul></div>)}
      </Fold>
      <Fold title="저울 없이 재기">
        <ul>{MEASURES.map(([f, a, h], i) => <li key={i} className="flex gap-3 border-t border-line py-2 text-callout first:border-0"><span className="w-28 shrink-0 font-semibold text-ink tabular-nums">{f} {a}</span><span className="text-ink-2">{h}</span></li>)}</ul>
        <div className="pt-4"><Items list={MEASURE_TIPS} /></div>
      </Fold>
      <Fold title="얼리고 녹이기">
        <ul className="pb-4">{FREEZE_DAYS.map((x) => <li key={x.what} className="flex justify-between gap-3 border-t border-line py-2 text-callout first:border-0"><span className="font-semibold text-ink">{x.what}</span><span className="text-right text-ink-2">{x.text}</span></li>)}</ul>
        <Items list={STORAGE} />
      </Fold>
      <Fold title="재료별 주의"><Items list={FOOD_CAUTIONS} /></Fold>
      <Fold title="양념, 돌 뒤에만">
        <ul>{SEASONINGS.map((x) => <li key={x.name} className="border-t border-line py-2 text-callout first:border-0"><p className="font-semibold text-ink">{x.name} <span className="font-normal text-ink-2">완료기 {x.done}</span></p><p className="text-ink-2">{x.text}</p>{x.before && <p className="text-caption text-warning">책에는 {x.before}도 있지만 돌 전에는 쓰지 않아요</p>}</li>)}</ul>
      </Fold>
      <Fold title="국 먹일 때"><ul className="flex flex-col gap-2">{SOUP_TIPS.map((t) => <li key={t} className="text-callout text-ink-2">{t}</li>)}</ul></Fold>
      <Fold title="자료에서 확인이 필요한 부분"><Items list={REVIEW_NOTES} /></Fold>
      <p className="px-5 pb-4 text-caption text-ink-3">가족이 올린 육아서 338~366쪽을 정리하고 지금 지침으로 바로잡은 참고 자료예요. 진단이나 치료를 대신하지 않아요</p>
    </div>
  );
}
