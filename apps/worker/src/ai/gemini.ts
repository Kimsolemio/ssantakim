/**
 * Gemini API (무료 등급) — Claude 키가 없을 때의 대안. SDK 없이 REST 로 호출한다.
 * 구조화 출력: generationConfig.responseMimeType=application/json + responseJsonSchema
 */
import { billedError, GenerationError, lazyFetch, type AiPart, type AiProvider, type JsonRequest, type JsonResult } from "./types";

export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  error?: { code?: number; message?: string; status?: string };
};

function toGeminiPart(part: AiPart) {
  if (part.type === "text") return { text: part.text };
  if (part.type === "youtube") return { fileData: { fileUri: part.url } }; // 공개 유튜브 영상은 URL만으로 이해한다
  if (part.type === "file") return { fileData: { fileUri: part.uri, mimeType: part.mediaType } };
  return { inlineData: { mimeType: part.mediaType, data: part.data } };
}

export function geminiProvider(opts: { apiKey: string; model?: string; fetch?: typeof fetch }): AiProvider {
  const model = opts.model || GEMINI_DEFAULT_MODEL;
  const doFetch = opts.fetch ?? lazyFetch;
  return {
    name: "gemini",
    model,
    async generateJson(req: JsonRequest): Promise<JsonResult> {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const body = {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: "user", parts: req.parts.map(toGeminiPart) }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: req.schema, maxOutputTokens: req.maxTokens ?? 8192, temperature: 0.7 },
      };
      let res: Response;
      try {
        // 영상(올린 파일·긴 유튜브)을 보는 답은 몇 분 걸리기도 한다. 그보다 오래 멈추면 끊는다
        res = await doFetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": opts.apiKey }, body: JSON.stringify(body), signal: AbortSignal.timeout(240_000) });
      } catch (e) {
        throw new GenerationError(`AI 서버에 연결하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`, 502);
      }
      let data: GeminiResponse;
      try { data = (await res.json()) as GeminiResponse; } catch { throw new GenerationError(`AI 응답을 읽지 못했습니다 (${res.status})`, 502); }

      if (!res.ok) {
        const status = data.error?.status ?? "", msg = data.error?.message ?? res.statusText;
        if (res.status === 400 && /API key/i.test(msg)) throw new GenerationError("AI API 키가 올바르지 않습니다 (Worker 설정 확인)", 502);
        if (res.status === 429 || status === "RESOURCE_EXHAUSTED") throw new GenerationError("무료 사용량 한도에 걸렸습니다. 1분 뒤 다시 시도하세요 (하루 한도면 내일)", 429, "ai_quota");
        if (res.status === 404) throw new GenerationError(`AI 모델을 찾을 수 없습니다: ${model} (GEMINI_MODEL 확인)`, 502, "model_missing");
        // 몰릴 때 자주 나온다 ("high demand"). 영상은 다른 모델로 한 번 더 해 본다
        if (res.status === 503 || status === "UNAVAILABLE") throw new GenerationError("AI가 지금 붐벼요. 잠시 뒤 다시 해 주세요", 503, "ai_busy");
        throw new GenerationError(`AI 호출 실패 (${res.status}): ${msg}`, 502);
      }
      if (data.promptFeedback?.blockReason) throw new GenerationError("AI가 이 요청을 처리할 수 없다고 판단했습니다", 422);
      const cand = data.candidates?.[0];
      const finish = cand?.finishReason ?? "";
      if (finish === "SAFETY" || finish === "PROHIBITED_CONTENT") throw billedError("AI가 이 요청에 응답할 수 없다고 판단했습니다", 422);
      if (finish === "MAX_TOKENS") throw billedError("응답이 너무 길어 잘렸습니다. 다시 시도하세요", 502);
      const text = (cand?.content?.parts ?? []).map((p) => p.text ?? "").join("");
      if (!text) throw billedError("AI가 빈 응답을 보냈습니다. 다시 시도하세요", 502);
      const u = data.usageMetadata ?? {};
      return { text, model, usage: { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) } };
    },
  };
}

const GEMINI_API = "https://generativelanguage.googleapis.com";
const GEMINI_HOST = "generativelanguage.googleapis.com";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Gemini가 받는 영상 형식으로 맞춘다 (모르는 형식이면 null). 아이폰 화면 녹화는 video/quicktime 으로 오는데 Gemini 이름은 video/mov
 */
export function geminiVideoType(raw: string | null | undefined): string | null {
  const t = (raw ?? "").split(";")[0].trim().toLowerCase();
  const alias: Record<string, string> = {
    "video/quicktime": "video/mov", "video/x-msvideo": "video/avi", "video/x-ms-wmv": "video/wmv", "video/3gpp2": "video/3gpp",
  };
  const ok = new Set(["video/mp4", "video/mpeg", "video/mov", "video/avi", "video/x-flv", "video/mpg", "video/webm", "video/wmv", "video/3gpp"]);
  const n = alias[t] ?? t;
  return ok.has(n) ? n : null;
}

/** Gemini 파일 이름 (files/영문숫자). 이 모양일 때만 확인·삭제 주소를 만든다 */
const FILE_NAME = /^files\/[a-z0-9_-]{1,100}$/i;

/** 올린 파일 지우기 (실패해도 48시간 뒤 저절로 지워진다). 오래 기다리지 않는다 */
async function removeFile(apiKey: string, name: string, f: typeof fetch): Promise<void> {
  if (!FILE_NAME.test(name)) return;
  try {
    const r = await f(`${GEMINI_API}/v1beta/${name}`, { method: "DELETE", headers: { "x-goog-api-key": apiKey }, redirect: "manual", signal: AbortSignal.timeout(5_000) });
    void r.body?.cancel();
  } catch { /* 48시간 뒤 저절로 지워진다 */ }
}

/**
 * 영상을 Gemini Files API 에 올리고 읽을 준비가 될 때까지 기다린다 (보통 몇 초).
 * base64 로 바꾸지 않고 그대로 올려 무료 요금제 CPU 한도 안에 든다. 다 쓰면 remove 로 바로 지우고, 준비에 실패해도 지운다.
 * 키는 Gemini 서버(https)에만 보낸다: 올릴 주소를 확인하고, 다른 곳으로 넘기는 응답(redirect)은 따라가지 않는다.
 * mediaType 은 geminiVideoType 으로 맞춘 값
 */
export async function geminiUploadVideo(
  apiKey: string, bytes: Uint8Array, mediaType: string, f: typeof fetch = lazyFetch, pollMs = 2000,
): Promise<{ uri: string; mediaType: string; remove: () => Promise<void> }> {
  // 연결이 끊기거나 시간이 다 되면 "서버 오류"가 아니라 올리지 못했다고 알린다
  const send: typeof fetch = async (input, init) => {
    try { return await f(input, init); }
    catch (e) { console.warn("gemini upload failed", e instanceof Error ? e.message : e); throw new GenerationError("영상을 AI에 올리지 못했어요 (연결)", 502); }
  };
  const start = await send(`${GEMINI_API}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey, "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(bytes.byteLength), "X-Goog-Upload-Header-Content-Type": mediaType, "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: "recipe-video" } }),
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  const uploadUrl = start.headers.get("x-goog-upload-url");
  void start.body?.cancel();
  let target: URL | null = null;
  try { target = new URL(uploadUrl ?? ""); } catch { /* 주소 없음 */ }
  // 올릴 곳은 Gemini 서버여야 한다 (키를 다른 곳에 보내지 않게)
  if (!start.ok || !target || target.protocol !== "https:" || target.hostname !== GEMINI_HOST) throw new GenerationError(`영상을 AI에 올리지 못했어요 (${start.status})`, 502);
  const up = await send(target.toString(), {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" },
    body: bytes,
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  });
  if (!up.ok) { void up.body?.cancel(); throw new GenerationError(`영상을 AI에 올리지 못했어요 (${up.status})`, 502); }
  type GeminiFile = { name?: string; uri?: string; state?: string };
  let file: GeminiFile | undefined;
  try { file = ((await up.json()) as { file?: GeminiFile }).file; } catch { /* 아래에서 실패로 */ }
  const name = file?.name ?? "";
  if (!FILE_NAME.test(name)) throw new GenerationError("AI가 영상을 준비하지 못했어요", 502);
  try {
    for (let i = 0; file?.state === "PROCESSING" && i < 30; i++) {
      await sleep(pollMs);
      const r = await f(`${GEMINI_API}/v1beta/${name}`, { headers: { "x-goog-api-key": apiKey }, redirect: "manual", signal: AbortSignal.timeout(10_000) });
      if (r.ok) file = (await r.json()) as GeminiFile;
      else void r.body?.cancel();
    }
  } catch { /* 아래에서 실패로 */ }
  if (file?.state !== "ACTIVE" || !file.uri) {
    await removeFile(apiKey, name, f);
    throw new GenerationError("AI가 영상을 준비하지 못했어요", 502);
  }
  return { uri: file.uri, mediaType, remove: () => removeFile(apiKey, name, f) };
}
