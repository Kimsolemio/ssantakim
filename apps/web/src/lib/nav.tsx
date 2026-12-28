import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { Tab } from "../components/TabBar";
import type { SharedPayload } from "./share";

/** 탭 사이 이동: 장보기에서 냉장고로 넣은 뒤 냉장고 탭에서 떨어지는 애니메이션을 보여 주는 등 */
type NavState = {
  tab: Tab;
  setTab: (t: Tab) => void;
  /** 냉장고 탭으로 가서 이 id 들이 떨어지는 애니메이션을 보여 준다 */
  dropIntoFridge: (ids: string[], message?: string) => void;
  /** 아직 처리하지 않은 떨어뜨리기 요청 (냉장고 탭이 처리하고 consume 한다) */
  fridgeDrop: { ids: string[]; message?: string } | null;
  consumeFridgeDrop: () => void;
  /** 냉장고 탭으로 가서 영수증 입력을 연다 */
  openReceipt: () => void;
  pendingReceipt: boolean;
  consumeReceipt: () => void;
  /** 레시피 탭으로 가서 링크·글 가져오기를 연다 (공유로 들어온 경우 등) */
  openImport: (p: SharedPayload) => void;
  pendingImport: SharedPayload | null;
  consumeImport: () => void;
  /** 레시피 탭으로 가서 AI 레시피 만들기를 연다 (auto 면 바로 시작) */
  openGenerate: (g: GenerateRequest) => void;
  pendingGenerate: GenerateRequest | null;
  consumeGenerate: () => void;
  /** 레시피 탭으로 가서 저장된 레시피를 연다 */
  openRecipe: (id: string) => void;
  pendingRecipe: string | null;
  consumeRecipe: () => void;
  /** 식단 화면 (탭과 상관없이 위에 뜬다: 레시피를 열었다 돌아와도 남아 있게). 값은 처음 보여 줄 주의 월요일 */
  planStart: string | null;
  openPlan: (start?: string) => void;
  closePlan: () => void;
  /** 이유식 화면 (탭 위에 뜬다). 값은 처음 보여 줄 칸 */
  baby: BabyTab | null;
  openBaby: (t?: BabyTab) => void;
  closeBaby: () => void;
};
export type BabyTab = "today" | "foods" | "recipes" | "guide";

export type GenerateRequest = { dish: string; notes?: string; auto?: boolean; servings?: number; /** 이유식으로 만들기 */ baby?: boolean; /** 식단의 새 메뉴에서 왔으면 그 줄: 저장한 레시피를 이어 준다 */ planId?: string };

const NavCtx = createContext<NavState | null>(null);

export function NavProvider({ initialTab, children }: { initialTab: Tab; children: ReactNode }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [fridgeDrop, setFridgeDrop] = useState<NavState["fridgeDrop"]>(null);
  const [pendingReceipt, setPendingReceipt] = useState(false);
  const dropIntoFridge = useCallback((ids: string[], message?: string) => { setFridgeDrop({ ids, message }); setTab("fridge"); }, []);
  const consumeFridgeDrop = useCallback(() => setFridgeDrop(null), []);
  const openReceipt = useCallback(() => { setPendingReceipt(true); setTab("fridge"); }, []);
  const consumeReceipt = useCallback(() => setPendingReceipt(false), []);
  const [pendingImport, setPendingImport] = useState<SharedPayload | null>(null);
  const openImport = useCallback((p: SharedPayload) => { setPendingImport(p); setTab("recipes"); }, []);
  const consumeImport = useCallback(() => setPendingImport(null), []);
  const [pendingGenerate, setPendingGenerate] = useState<GenerateRequest | null>(null);
  const openGenerate = useCallback((g: GenerateRequest) => { setPendingGenerate(g); setTab("recipes"); }, []);
  const consumeGenerate = useCallback(() => setPendingGenerate(null), []);
  const [pendingRecipe, setPendingRecipe] = useState<string | null>(null);
  const openRecipe = useCallback((id: string) => { setPendingRecipe(id); setTab("recipes"); }, []);
  const consumeRecipe = useCallback(() => setPendingRecipe(null), []);
  const [planStart, setPlanStart] = useState<string | null>(null);
  const openPlan = useCallback((start?: string) => setPlanStart(start ?? ""), []);
  const closePlan = useCallback(() => setPlanStart(null), []);
  const [baby, setBaby] = useState<BabyTab | null>(null);
  const openBaby = useCallback((t: BabyTab = "today") => setBaby(t), []);
  const closeBaby = useCallback(() => setBaby(null), []);
  return (
    <NavCtx.Provider value={{
      tab, setTab, dropIntoFridge, fridgeDrop, consumeFridgeDrop, openReceipt, pendingReceipt, consumeReceipt, openImport, pendingImport, consumeImport,
      openGenerate, pendingGenerate, consumeGenerate, openRecipe, pendingRecipe, consumeRecipe, planStart, openPlan, closePlan,
      baby, openBaby, closeBaby,
    }}>
      {children}
    </NavCtx.Provider>
  );
}

export function useNav(): NavState {
  const v = useContext(NavCtx);
  if (!v) throw new Error("useNav must be inside NavProvider");
  return v;
}
