/**
 * 앱이 기본 모델로 하는 일(레시피·웹 검색 레시피·영수증·바꾸기·추천·이유식·가져오기)을 실제 AI로 한 번씩 해 보고,
 * 몇 초 걸리는지와 결과가 앱의 검증을 통과하는지를 모델별로 견준다. 기본 모델을 바꾸기 전에 쓴다. 실제 요금이 든다.
 *   COOK_SPEED=1 COOK_ANTHROPIC_API_KEY=sk-ant-... pnpm --filter @cook/worker exec vitest run speed
 * GitHub에서는 .github/workflows/ai-speed.yml 이 한 번 돌린다.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { ImportResult, importResultJsonSchema } from "@cook/shared";
import { afterAll, describe, it } from "vitest";
import type { AiProvider } from "../src/ai";
import { claudeProvider } from "../src/ai/claude";
import { adaptRecipe } from "../src/assist";
import { IMPORT_SYSTEM_PROMPT } from "../src/prompts";
import { scanReceipt } from "../src/receipt";
import { generateRecipe, parseAiJson } from "../src/recipe";
import { suggestMenus } from "../src/suggest";
import { SAMPLE_RECIPE } from "./helpers";

const key = process.env.COOK_ANTHROPIC_API_KEY;
const on = !!key && process.env.COOK_SPEED === "1";

// 가상의 영상 설명란 (실제 채널·인물 아님)
const DESCRIPTION = `유튜브 영상
제목: 초간단 돼지고기 김치찌개 | 15분 완성
채널: 주말부엌(가상)

설명란:
오늘은 누구나 실패 없는 돼지고기 김치찌개를 만들어 볼게요!
구독과 좋아요는 큰 힘이 됩니다 🙏

[재료] 2~3인분
- 신김치 1/4포기 (약 300g)
- 돼지고기 앞다리살 200g
- 두부 반 모
- 대파 1대
- 양파 1/2개
- 청양고추 1개
- 쌀뜨물 500ml (없으면 물)
- 고춧가루 1큰술
- 다진 마늘 1큰술
- 국간장 1큰술
- 설탕 1/2작은술
- 김칫국물 3큰술
- 식용유 1큰술

[만드는 법]
00:30 냄비에 식용유를 두르고 돼지고기를 중불에서 3분 볶아요.
01:10 김치를 넣고 5분 더 볶아 주세요. 설탕을 조금 넣으면 신맛이 줄어요.
02:00 쌀뜨물과 김칫국물을 붓고 센불에서 끓여요.
02:40 끓어오르면 고춧가루, 다진 마늘, 국간장을 넣고 중약불에서 10분 끓여요.
03:30 두부, 양파, 대파, 청양고추를 넣고 3분 더 끓이면 완성!

TIP) 김치가 덜 익었으면 식초를 반 작은술 넣어 보세요.

#김치찌개 #집밥 #자취요리`;

type Done = { usage: { input: number; output: number }; model: string; note: string; full: unknown };
const recipeNote = (r: { title: string; ingredients: { name: string }[]; steps: unknown[] }) =>
  `${r.title} · 재료 ${r.ingredients.length} (${r.ingredients.map((x) => x.name).join(", ")}) · 단계 ${r.steps.length}`;

const JOBS: Record<string, (ai: AiProvider) => Promise<Done>> = {
  레시피: async (ai) => {
    const r = await generateRecipe(ai, { dish: "돼지고기 김치찌개", servings: 2, notes: null, profile: null });
    return { ...r, note: recipeNote(r.recipe), full: r.recipe };
  },
  "인기 레시피 찾아서": async (ai) => {
    const r = await generateRecipe(ai, { dish: "들기름 막국수", servings: 2, notes: null, profile: null, research: true });
    const refs = r.recipe.source.type === "generated" ? r.recipe.source.refs ?? [] : [];
    if (!refs.length) throw new Error("웹에서 찾은 글이 없음");
    return { ...r, note: `참고한 글 ${refs.length} · ${recipeNote(r.recipe)}`, full: r.recipe };
  },
  추천: async (ai) => {
    const r = await suggestMenus(ai, {
      items: [{ name: "두부", daysLeft: 1 }, { name: "애호박", daysLeft: 3 }, { name: "달걀" }, { name: "돼지고기 앞다리살", daysLeft: 2 }, { name: "신김치" }],
      mustUse: ["두부"], exclude: [], servings: 2, recent: [], avoid: [], count: 4,
    });
    return { ...r, note: `${r.suggestions.length}개 (걸러 냄 ${r.dropped}): ${r.suggestions.map((x) => x.title).join(", ")}`, full: r.suggestions };
  },
  "이유식 8개월": async (ai) => {
    const r = await generateRecipe(ai, { dish: "소고기 애호박 죽", servings: 1, notes: null, profile: null, baby: { months: 8, allergies: [], ok: [], bad: [] } });
    return { ...r, note: recipeNote(r.recipe), full: r.recipe };
  },
  바꾸기: async (ai) => {
    const r = await adaptRecipe(ai, { recipe: SAMPLE_RECIPE, instruction: "덜 맵게, 새우를 넣어서", servings: 2, fridge: ["새우", "마늘"], profile: null });
    return { ...r, note: `${r.summary} → ${recipeNote(r.recipe)}`, full: r.recipe };
  },
  영수증: async (ai) => {
    const data = readFileSync(new URL("./fixtures/sample-receipt.png", import.meta.url)).toString("base64");
    const r = await scanReceipt(ai, { images: [{ mediaType: "image/png", data }], today: "2026-10-12" });
    return { ...r, note: `${r.scan.purchasedAt} · 물건 ${r.scan.items.length} (먹을 것 ${r.scan.items.filter((x) => x.isFood).length})`, full: r.scan };
  },
  가져오기: async (ai) => {
    const out = await ai.generateJson({ system: IMPORT_SYSTEM_PROMPT, parts: [{ type: "text", text: DESCRIPTION }], schema: importResultJsonSchema(), effort: "medium", maxTokens: 16000 });
    const r = parseAiJson(out.text, ImportResult);
    return { ...out, note: r.recipe ? recipeNote(r.recipe) : "레시피 없음", full: r };
  },
};

/** 지금 쓰는 모델은 견줄 만큼만, 새 모델은 모든 일을 */
const CASES: { model: string; jobs: string[] }[] = [
  { model: "claude-sonnet-5-5", jobs: ["레시피", "추천"] },
  { model: "claude-sonnet-5-6", jobs: Object.keys(JOBS) },
];

const rows: string[] = [];

describe.skipIf(!on)("실제 AI 견주기", () => {
  for (const { model, jobs } of CASES) for (const job of jobs) {
    it.concurrent(`${model} ${job}`, async () => {
      const t0 = Date.now();
      const sec = () => ((Date.now() - t0) / 1000).toFixed(1);
      try {
        const r = await JOBS[job](claudeProvider({ apiKey: key!, model }));
        rows.push(`| ${job} | ${r.model} | **${sec()}초** | 입력 ${r.usage.input} · 출력 ${r.usage.output} | ${r.note} |`);
        console.log(`${job} ${model}\n${JSON.stringify(r.full)}`);
      } catch (e) {
        rows.push(`| ${job} | ${model} | 실패 (${sec()}초) | | ${e instanceof Error ? e.message.slice(0, 200) : String(e)} |`);
        throw e;
      }
    }, 300_000);
  }

  afterAll(() => {
    const table = ["| 하는 일 | 모델 | 걸린 시간 | 토큰 | 결과 |", "|---|---|---|---|---|", ...rows.sort()].join("\n");
    console.log(table);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### 실제 AI 견주기\n\n${table}\n\n`);
  });
});
