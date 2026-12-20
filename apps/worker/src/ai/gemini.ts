/**
 * Gemini API (무료 등급) — Claude 키가 없을 때의 대안. SDK 없이 REST 로 호출한다.
 * 구조화 출력: generationConfig.responseMimeType=application/json + responseJsonSchema
 */
import { billedError, GenerationError, lazyFetch, type AiPart, type AiProvider, type JsonRequest, type JsonResult } from "./types";

export const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";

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
        res = await doFetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": opts.apiKey }, body: JSON.stringify(body) });
      } catch (e) {
        throw new GenerationError(`AI 서버에 연결하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`, 502);
      }
      let data: GeminiResponse;
      try { data = (await res.json()) as GeminiResponse; } catch { throw new GenerationError(`AI 응답을 읽지 못했습니다 (${res.status})`, 502); }

      if (!res.ok) {
        const status = data.error?.status ?? "", msg = data.error?.message ?? res.statusText;
        if (res.status === 400 && /API key/i.test(msg)) throw new GenerationError("AI API 키가 올바르지 않습니다 (Worker 설정 확인)", 502);
        if (res.status === 429 || status === "RESOURCE_EXHAUSTED") throw new GenerationError("무료 사용량 한도에 걸렸습니다. 1분 뒤 다시 시도하세요 (하루 한도면 내일)", 429);
        if (res.status === 404) throw new GenerationError(`AI 모델을 찾을 수 없습니다: ${model} (GEMINI_MODEL 확인)`, 502);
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 영상을 Gemini Files API 에 올리고 읽을 준비가 될 때까지 기다린다 (보통 몇 초).
 * base64 로 바꾸지 않고 그대로 올려 무료 요금제 CPU 한도 안에 든다. 파일은 48시간 뒤 저절로 지워지지만 다 쓰면 remove 로 바로 지운다
 */
export async function geminiUploadVideo(
  apiKey: string, bytes: Uint8Array, mediaType: string, f: typeof fetch = lazyFetch,
): Promise<{ uri: string; mediaType: string; remove: () => Promise<void> }> {
  const start = await f(`${GEMINI_API}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey, "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(bytes.byteLength), "X-Goog-Upload-Header-Content-Type": mediaType, "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: "recipe-video" } }),
    signal: AbortSignal.timeout(15_000),
  });
  const uploadUrl = start.headers.get("x-goog-upload-url");
  void start.body?.cancel();
  let host = "";
  try { host = new URL(uploadUrl ?? "").hostname; } catch { /* 주소 없음 */ }
  // 올릴 곳은 Gemini 서버여야 한다 (키를 다른 곳에 보내지 않게)
  if (!start.ok || !uploadUrl || host !== "generativelanguage.googleapis.com") throw new GenerationError(`영상을 AI에 올리지 못했어요 (${start.status})`, 502);
  const up = await f(uploadUrl, {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" },
    body: bytes,
    signal: AbortSignal.timeout(60_000),
  });
  if (!up.ok) throw new GenerationError(`영상을 AI에 올리지 못했어요 (${up.status})`, 502);
  type GeminiFile = { name?: string; uri?: string; state?: string };
  let file = ((await up.json()) as { file?: GeminiFile }).file;
  for (let i = 0; file?.state === "PROCESSING" && i < 30; i++) {
    await sleep(2000);
    const r = await f(`${GEMINI_API}/v1beta/${file.name}`, { headers: { "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(10_000) });
    if (r.ok) file = (await r.json()) as GeminiFile;
    else void r.body?.cancel();
  }
  if (file?.state !== "ACTIVE" || !file.uri || !file.name) throw new GenerationError("AI가 영상을 준비하지 못했어요", 502);
  const name = file.name;
  return {
    uri: file.uri, mediaType,
    remove: async () => { try { const r = await f(`${GEMINI_API}/v1beta/${name}`, { method: "DELETE", headers: { "x-goog-api-key": apiKey } }); void r.body?.cancel(); } catch { /* 48시간 뒤 저절로 지워진다 */ } },
  };
}
