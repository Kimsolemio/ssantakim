/**
 * 요리를 도와주는 Claude 기능들: 물어보기, 레시피 바꾸기, 대체 재료.
 */
import {
  AdaptResult, AskResult, SubstituteResult, adaptResultJsonSchema, askResultJsonSchema, provisionalKey, sameFood, substituteResultJsonSchema,
  type BabyContext, type FamilyProfile,
} from "@cook/shared";
import type { AiProvider, ProviderName } from "./ai";
import {
  ADAPT_SYSTEM_PROMPT, ASK_SYSTEM_PROMPT, BABY_ASK_RULES, babyRules, SUBSTITUTE_SYSTEM_PROMPT,
  buildAdaptUserMessage, buildAskUserMessage, buildSubstituteUserMessage,
} from "./prompts";
import { babyAnswer, babyFollowups, babySubstitutes, babySummary, babyUsable, withBabyCheck } from "./baby";
import { parseAiJson } from "./recipe";

const ASK_SCHEMA = askResultJsonSchema();
const ADAPT_SCHEMA = adaptResultJsonSchema();
const SUB_SCHEMA = substituteResultJsonSchema();

type Meta = { provider: ProviderName; model: string; usage: { input: number; output: number } };
type RecipeLite = Parameters<typeof buildAskUserMessage>[0]["recipe"];

export async function askChef(ai: AiProvider, input: Omit<Parameters<typeof buildAskUserMessage>[0], "recipe"> & { recipe: RecipeLite; baby?: BabyContext | null }): Promise<AskResult & Meta> {
  const out = await ai.generateJson({
    system: input.baby ? `${ASK_SYSTEM_PROMPT}\n${babyRules(input.baby)}${BABY_ASK_RULES}` : ASK_SYSTEM_PROMPT,
    parts: [{ type: "text", text: buildAskUserMessage(input) }],
    schema: ASK_SCHEMA,
    effort: "low",
    maxTokens: 3000,
    cache: true,
  });
  const r = parseAiJson(out.text, AskResult);
  return { answer: input.baby ? babyAnswer(r.answer, input.baby) : r.answer, followups: (input.baby ? babyFollowups(r.followups, input.baby) : r.followups).slice(0, 3), provider: ai.name, model: out.model, usage: out.usage };
}

type AdaptInput = { recipe: unknown; instruction: string; servings: number; fridge: string[]; profile?: FamilyProfile | null; baby?: BabyContext | null };

/** 어른 레시피를 이유식으로 바꿀 때는 월령 표로 다시 보고, 안 되는 재료가 있으면 한 번 더 고친다 */
export async function adaptRecipe(ai: AiProvider, input: AdaptInput): Promise<AdaptResult & Meta> {
  const baby = input.baby;
  if (!baby) return adaptOnce(ai, input);
  const r = await withBabyCheck(baby, (fix) => adaptOnce(ai, { ...input, profile: null, instruction: fix ? `${input.instruction}. ${fix}` : input.instruction }));
  return { ...r, summary: babySummary(r.summary, baby, r.recipe.ingredients.map((i) => i.name)) };
}

async function adaptOnce(ai: AiProvider, input: AdaptInput): Promise<AdaptResult & Meta> {
  const out = await ai.generateJson({
    system: input.baby ? `${ADAPT_SYSTEM_PROMPT}\n${babyRules(input.baby)}\n- 어른 요리와 함께 만든다면 간하기 전에 언제 덜어 내면 되는지를 tips 첫 줄에 적습니다.` : ADAPT_SYSTEM_PROMPT,
    parts: [{ type: "text", text: buildAdaptUserMessage(input) }],
    schema: ADAPT_SCHEMA,
    effort: "medium",
    maxTokens: 16000,
  });
  // 바꾼 레시피의 출처는 "AI 생성"
  const r = parseAiJson(out.text, AdaptResult, (raw) => {
    const o = raw as { recipe?: Record<string, unknown> } | null;
    if (o?.recipe && typeof o.recipe === "object") o.recipe.source = { type: "generated" };
    return o;
  });
  return { ...r, provider: ai.name, model: out.model, usage: out.usage };
}

export async function suggestSubstitutes(ai: AiProvider, raw: Parameters<typeof buildSubstituteUserMessage>[0] & { baby?: BabyContext | null }): Promise<SubstituteResult & Meta> {
  const { baby, ...rest } = raw;
  // 이유식이면 냉장고에서 지금 먹일 수 있는 것만 보여 주고, 양념은 늘 있는 것으로 치지 않는다
  const input = baby ? { ...rest, fridge: babyUsable(rest.fridge.map((name) => ({ name })), baby).map((x) => x.name), staples: ["물"] } : rest;
  const out = await ai.generateJson({
    system: baby ? `${SUBSTITUTE_SYSTEM_PROMPT}\n${babyRules(baby)}` : SUBSTITUTE_SYSTEM_PROMPT,
    parts: [{ type: "text", text: buildSubstituteUserMessage(input) }],
    schema: SUB_SCHEMA,
    effort: "low",
    maxTokens: 4000,
    cache: true,
  });
  const r = parseAiJson(out.text, SubstituteResult);
  // 냉장고에 있다고 한 것이 정말 목록에 있는지 다시 확인
  const named = (n: string) => ({ name: n, key: provisionalKey(n) });
  const items = (baby ? babySubstitutes(r.items, baby) : r.items).map((it) => ({ ...it, options: it.options.slice(0, 3).map((o) => ({ ...o, fromFridge: input.fridge.some((f) => sameFood(named(f), named(o.name))) })) }));
  return { items, provider: ai.name, model: out.model, usage: out.usage };
}
