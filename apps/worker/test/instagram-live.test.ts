/**
 * 실제 인스타 게시물로 점검 (.github/workflows/instagram-probe.yml). 주소가 있을 때만 돈다.
 *   COOK_INSTAGRAM_URL=https://www.instagram.com/p/... [COOK_ANTHROPIC_API_KEY=sk-ant-...] pnpm --filter @cook/worker exec vitest run instagram-live
 * 이 컴퓨터에서 직접 읽기 + (키가 있으면) Claude 웹 읽기, 링크 가져오기, 릴스 영상 장면으로 레시피 정리까지 결과만 적는다.
 * 장면 뽑기는 앱(브라우저) 대신 ffmpeg 로 같은 간격·크기로 한다. 실패로 끝나지 않는다.
 * COOK_GEMINI_API_KEY 가 있으면 Gemini가 영상을 통째로(소리까지) 읽는지도 본다:
 * 말로만 레시피를 읽어 주는 영상(espeak-ng 로 만든 소리 + 글자 없는 화면, mp4·mov)과, 릴스 영상 그 자체.
 */
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { claudeProvider } from "../src/ai/claude";
import { importFromText, importFromUrl, importFromVideo, type ImportResponse } from "../src/import";
import { fetchInstagramVideo, instagramPost, instagramShortcode, resolveInstagramUrl } from "../src/instagram";
import { PAGE_READ_PROMPT } from "../src/prompts";

const url = process.env.COOK_INSTAGRAM_URL;
const key = process.env.COOK_ANTHROPIC_API_KEY;
const gemKey = process.env.COOK_GEMINI_API_KEY;
/** 서버에 설정한 Gemini 모델 (wrangler.toml) */
const configured = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").match(/^GEMINI_MODEL = "(.*?)"/m)?.[1] ?? "gemini-2.5-flash";
/** 말소리 점검에서 견줘 볼 모델들 (COOK_GEMINI_MODELS=a,b 로 바꾼다). 첫 줄이 서버 설정 */
const MODELS = [...new Set((process.env.COOK_GEMINI_MODELS || [configured, "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash", "gemini-flash-latest", "gemini-omni-1.2-flash"].join(","))
  .split(",").map((m) => m.trim()).filter(Boolean))];
/** 말소리 점검에서 처음으로 레시피를 찾은 모델 (mov·릴스 점검은 이 모델로) */
let working: string | null = null;
/** 진짜 서버와 같은 설정: 다른 일은 Claude, 영상은 Gemini */
const gemEnv = (model = working ?? configured) => ({ GEMINI_API_KEY: gemKey!, ...(key ? { ANTHROPIC_API_KEY: key } : {}), GEMINI_MODEL: model });

function summary(r: ImportResponse) {
  const rec = r.result.recipe;
  return {
    via: r.via, provider: r.provider, model: r.model, hasRecipe: r.result.hasRecipe, reason: r.result.reason, title: rec?.title ?? null,
    ingredients: rec?.ingredients.map((i) => `${i.name} ${i.qty ?? ""}${i.unit === "기타" ? "" : i.unit}${i.note ? ` (${i.note})` : ""}`) ?? [],
    steps: rec?.steps.map((x) => x.text) ?? [],
  };
}

/** 말로만 레시피를 읽어 주는 영상 (화면에는 글자 없이 색만). 소리를 못 들으면 레시피를 찾을 수 없다 */
const SPEECH = "간장찜닭 양념 만드는 법입니다. 간장 다섯 큰술, 설탕 두 큰술, 다진 마늘 한 큰술을 섞어 주세요. 닭 오백 그램에 양념을 붓고 뚜껑을 덮어 중불에서 이십 분 졸여 주세요. 마지막에 대파 한 대를 썰어 올리면 끝입니다.";

/** 말소리 영상에 꼭 나와야 하는 재료 (몇 개를 제대로 들었나) */
const SPOKEN = ["간장", "설탕", "마늘", "닭", "대파"];
const G = "https://generativelanguage.googleapis.com/v1beta";

/** 사람처럼 읽는 말소리: Gemini 음성 모델로 만들고(24kHz PCM → wav), 안 되면 espeak-ng */
async function speechWav(dir: string): Promise<string | null> {
  const wav = join(dir, "speech.wav");
  for (const model of ["gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"]) {
    try {
      const r = await fetch(`${G}/models/${model}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": gemKey! },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `요리 영상 내레이션처럼 또박또박 자연스럽게 읽어 주세요: ${SPEECH}` }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } } },
        }),
      });
      const j = await r.json() as { candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[]; error?: { message?: string } };
      const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!r.ok || !part?.data) { console.log("GEMINI VOICE", JSON.stringify({ model, status: r.status, error: j.error?.message?.slice(0, 200) ?? "소리 없음" })); continue; }
      const rate = /rate=(\d+)/.exec(part.mimeType ?? "")?.[1] ?? "24000";
      const pcm = join(dir, "speech.pcm");
      writeFileSync(pcm, Buffer.from(part.data, "base64"));
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "s16le", "-ar", rate, "-ac", "1", "-i", pcm, wav]);
      console.log("GEMINI VOICE", JSON.stringify({ model, mimeType: part.mimeType }));
      return wav;
    } catch (e) { console.log("GEMINI VOICE", JSON.stringify({ model, error: e instanceof Error ? e.message.slice(0, 200) : String(e) })); }
  }
  try { execFileSync("espeak-ng", ["-v", "ko", "-s", "135", "-w", wav, SPEECH]); console.log("GEMINI VOICE", "espeak-ng"); return wav; }
  catch { return null; }
}

/** Gemini 답이 막혔을 때 이유를 보려고 생성 응답만 엿본다 (앱 코드는 그대로) */
const peekFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (u.includes(":generateContent")) {
    const j = await res.clone().json().catch(() => null) as { candidates?: { finishReason?: string; safetyRatings?: unknown; finishMessage?: string }[]; promptFeedback?: unknown; usageMetadata?: unknown } | null;
    const c = j?.candidates?.[0];
    if (c?.finishReason !== "STOP" || !res.ok) console.log("GEMINI RAW", JSON.stringify({ status: res.status, finish: c?.finishReason ?? null, finishMessage: c?.finishMessage ?? null, safety: c?.safetyRatings ?? null, prompt: j?.promptFeedback ?? null, usage: j?.usageMetadata ?? null }).slice(0, 1500));
  }
  return res;
};

/** 바쁨(503)은 잠깐 기다렸다 한 번 더 */
async function watchOnce(model: string, bytes: Uint8Array, type: string, input: { text: string | null; url: string | null }) {
  for (let attempt = 1; ; attempt++) {
    try { return await importFromVideo(gemEnv(model), { bytes, type }, input, peekFetch); }
    catch (e) {
      if (attempt < 3 && e instanceof Error && /\(503\)|high demand/i.test(e.message)) { await new Promise((r) => setTimeout(r, 8000 * attempt)); continue; }
      throw e;
    }
  }
}

describe.skipIf(!gemKey)("live Gemini video", () => {
  it("hears a recipe that is only spoken (mp4 per model, then iPhone mov)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "speech-"));
    const wav = await speechWav(dir);
    if (!wav) { console.log("GEMINI SPEECH", "말소리를 만들지 못함: 건너뜀"); return; }
    const make = (ext: string) => {
      const out = join(dir, `speech.${ext}`);
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0xd9c7a7:s=480x854:r=15", "-i", wav, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", out]);
      return new Uint8Array(readFileSync(out));
    };
    const tryOne = async (model: string, type: string, bytes: Uint8Array) => {
      const t0 = Date.now();
      try {
        const r = await watchOnce(model, bytes, type, { text: null, url: null });
        const names = r.result.recipe?.ingredients.map((i) => i.name).join(" ") ?? "";
        const heard = SPOKEN.filter((n) => names.includes(n)).length;
        console.log("GEMINI SPEECH", JSON.stringify({ model, type, bytes: bytes.byteLength, seconds: Math.round((Date.now() - t0) / 1000), heard: `${heard}/${SPOKEN.length}`, ...summary(r) }));
        return r.result.hasRecipe && heard >= 4;
      } catch (e) {
        console.log("GEMINI SPEECH", JSON.stringify({ model, type, bytes: bytes.byteLength, seconds: Math.round((Date.now() - t0) / 1000), error: e instanceof Error ? e.message.slice(0, 400) : String(e) }));
        return false;
      }
    };
    // 모델마다 안드로이드식 mp4 로 견줘 보고, 제대로 들은 첫 모델로 아이폰 화면 녹화(mov)도
    const mp4 = make("mp4");
    for (const model of MODELS) if ((await tryOne(model, "video/mp4", mp4)) && !working) working = model;
    await tryOne(working ?? configured, "video/quicktime", make("mov"));
  }, 900_000);
});

describe.skipIf(!url)("live Instagram", () => {
  it("reads the post from this machine", async () => {
    const resolved = await resolveInstagramUrl(url!, fetch);
    const p = await instagramPost(resolved.url, fetch);
    console.log("THIS MACHINE", JSON.stringify({ resolved, blocked: p.blocked, missing: p.missing, caption: p.post?.caption?.slice(0, 300) ?? null, username: p.post?.username ?? null, image: !!p.post?.image, video: !!p.post?.video }));
  }, 60_000);

  it.skipIf(!key)("lets Claude read the embed page", async () => {
    const resolved = await resolveInstagramUrl(url!, fetch);
    const code = instagramShortcode(resolved.url);
    const target = code ? `https://www.instagram.com/p/${code}/embed/captioned/` : resolved.url;
    const t0 = Date.now();
    const r = await claudeProvider({ apiKey: key! }).research!({
      system: PAGE_READ_PROMPT, prompt: `이 인스타그램 게시물의 캡션에 있는 레시피를 읽어 주세요: ${target}`, searches: 0, fetches: 1, maxTokens: 4000,
    });
    console.log("CLAUDE", JSON.stringify({ seconds: Math.round((Date.now() - t0) / 1000), target, sources: r.sources, text: r.text.slice(0, 600) }));
  }, 180_000);

  it.skipIf(!key)("imports the link like the app does, then reads the reel's frames", async () => {
    const env = { ANTHROPIC_API_KEY: key!, AI_PROVIDER: "claude", CLAUDE_MODEL: process.env.COOK_CLAUDE_MODEL || "claude-sonnet-5-5" };
    const probe = process.env.COOK_PROBE_URL, probeToken = process.env.COOK_PROBE_TOKEN;
    // 영상과 캡션: Cloudflare 임시 Worker가 있으면 진짜 서버와 같은 곳에서 받고, 없으면 이 컴퓨터에서 앱처럼 링크부터
    let caption: string | null = null, bytes: Uint8Array | null = null;
    if (probe && probeToken) {
      const r = await fetch(`${probe}/?video=1&t=${encodeURIComponent(probeToken)}&u=${encodeURIComponent(url!)}`);
      if (r.ok) { caption = decodeURIComponent(r.headers.get("x-caption") ?? "") || null; bytes = new Uint8Array(await r.arrayBuffer()); }
      console.log("REEL VIDEO", JSON.stringify({ from: "cloudflare", status: r.status, bytes: bytes?.byteLength ?? 0, caption }));
    } else {
      const t0 = Date.now();
      const r = await importFromUrl(env, url!, fetch);
      console.log("IMPORT URL", JSON.stringify({ seconds: Math.round((Date.now() - t0) / 1000), via: r.via, model: r.model, video: r.video ?? null, hasRecipe: r.result.hasRecipe, reason: r.result.reason, title: r.result.recipe?.title ?? null }));
      if (r.result.hasRecipe || !r.video) return;
      caption = r.video.caption;
      const resolved = await resolveInstagramUrl(url!, fetch);
      const p = await instagramPost(resolved.url, fetch);
      const v = p.post?.video ? await fetchInstagramVideo(p.post.video, fetch) : null;
      if (v) bytes = new Uint8Array(await new Response(v.body).arrayBuffer());
    }
    if (!bytes?.byteLength) { console.log("REEL", "영상을 받지 못함"); return; }
    // Gemini가 있으면 진짜 서버처럼 먼저 영상을 통째로(소리까지) 본다
    if (gemKey) {
      const t0 = Date.now();
      try {
        const g = await watchOnce(working ?? configured, bytes, "video/mp4", { text: caption, url: url! });
        console.log("REEL GEMINI", JSON.stringify({ model: working ?? configured, seconds: Math.round((Date.now() - t0) / 1000), bytes: bytes.byteLength, ...summary(g) }));
      } catch (e) {
        console.log("REEL GEMINI", JSON.stringify({ seconds: Math.round((Date.now() - t0) / 1000), error: e instanceof Error ? e.message.slice(0, 400) : String(e) }));
      }
    }
    const dir = mkdtempSync(join(tmpdir(), "reel-"));
    const file = join(dir, "reel.mp4");
    writeFileSync(file, bytes);
    // 앱과 같게: 앞뒤를 조금 빼고 고르게 최대 12장, 긴 변 768px
    const duration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
    const n = Math.max(1, Math.min(12, Math.floor(duration / 1.5) || 1));
    const start = Math.min(0.5, duration / 4), end = Math.max(start, duration - 0.3);
    const times = n === 1 ? [duration / 2] : Array.from({ length: n }, (_, i) => start + ((end - start) * i) / (n - 1));
    const images = times.map((t, i) => {
      const out = join(dir, `f${i}.jpg`);
      execFileSync("ffmpeg", ["-v", "error", "-ss", t.toFixed(2), "-i", file, "-frames:v", "1", "-vf", "scale='if(gt(iw,ih),768,-2)':'if(gt(iw,ih),-2,768)'", "-q:v", "5", out]);
      return { mediaType: "image/jpeg" as const, data: Buffer.from(readFileSync(out)).toString("base64") };
    });
    const t1 = Date.now();
    const f = await importFromText(env, { text: caption, url: url!, images, frames: true });
    const rec = f.result.recipe;
    console.log("REEL", JSON.stringify({ seconds: Math.round((Date.now() - t1) / 1000), model: f.model, duration, frames: images.length, bytes: bytes.byteLength, hasRecipe: f.result.hasRecipe, reason: f.result.reason, title: rec?.title ?? null,
      ingredients: rec?.ingredients.map((i) => `${i.name} ${i.qty ?? ""}${i.unit === "기타" ? "" : i.unit}${i.note ? ` (${i.note})` : ""}`) ?? [],
      steps: rec?.steps.map((x) => x.text) ?? [] }));
  }, 300_000);
});
