import { ImportResult, importResultJsonSchema, type RecipeSource } from "@cook/shared";
import { GenerationError, lazyFetch, selectProvider, type AiEnv, type AiPart, type AiProvider, type ImageMediaType, type ProviderName } from "./ai";
import { GEMINI_DEFAULT_MODEL, geminiProvider, geminiUploadVideo, geminiVideoType } from "./ai/gemini";
import { IMPORT_SYSTEM_PROMPT, PAGE_READ_PROMPT } from "./prompts";
import { parseAiJson } from "./recipe";
import {
  fetchInstagramImage, fetchInstagramVideo, instagramBlocked as igBlockedNow, instagramPost, instagramShortcode, isInstagramShare, MAX_VIDEO,
  markInstagramBlocked, recallInstagramVideo, rememberInstagramVideo, resolveInstagramUrl,
} from "./instagram";
import {
  htmlToText, isSafePublicUrl, jsonLdRecipeText, linkKind, metaContent, naverBlogMobileUrl, readLimited, youtubeId, youtubePageInfo,
} from "./extract";

const SCHEMA = importResultJsonSchema();
const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36 FamilyCookBot/1.0";

export type ImportEnv = AiEnv & {
  YOUTUBE_API_KEY?: string;
  /** "off" 면 인스타 게시물을 서버에서 읽지 않는다 (인스타 정책이 바뀌거나 문제가 생길 때 끄는 스위치) */
  INSTAGRAM_EMBED?: string;
  /** 하루 한도 KV: 인스타가 막고 있는지 서버끼리 나눠 안다 */
  USAGE?: KVNamespace;
};
/** 어디서 레시피를 읽었는지 (화면 안내용) */
export type ImportVia = "youtube_description" | "youtube_video" | "jsonld" | "page" | "caption" | "photo" | "instagram_caption" | "instagram_video" | "video";
/**
 * video: 인스타 릴스라 영상으로 더 볼 수 있다 (앱이 /import/instagram-video 로 영상을 받아 장면을 뽑아 보낸다).
 * caption 은 장면과 함께 보낼 짧은 캡션. model 이 빈 문자열이면 AI를 부르지 않은 답이다
 */
export type ImportResponse = { result: ImportResult; via: ImportVia; provider: ProviderName; model: string; video?: { caption: string | null } };

/** 글뿐인지 (사진·영상이 섞이면 읽기가 어려워 기본 모델로 깊게 본다) */
const textOnly = (parts: AiPart[]) => parts.every((p) => p.type === "text");

/**
 * 글에 적힌 레시피를 옮겨 적는 일은 빠른 모델로 충분하다.
 * 속도 시험(test/speed.test.ts, 유튜브 설명란): Opus medium 18.7초, Opus low 13.2초, Haiku low 6.2초. 재료 13개는 모두 똑같이 찾았다
 */
const importAi = (env: AiEnv, parts: AiPart[]): AiProvider => selectProvider(env, undefined, textOnly(parts) ? "fast" : "main");

async function runImport(ai: AiProvider, parts: AiPart[], source: RecipeSource, via: ImportVia): Promise<ImportResponse> {
  const out = await ai.generateJson({ system: IMPORT_SYSTEM_PROMPT, parts, schema: SCHEMA, effort: textOnly(parts) ? "low" : "medium", maxTokens: 16000 });
  // source 는 앱이 원본 정보로 바꾼다. AI가 이상한 주소를 적어도 검증에서 떨어지지 않게 미리 비운다
  const r = parseAiJson(out.text, ImportResult, (raw) => {
    const o = raw as { recipe?: { source?: unknown } | null } | null;
    if (o && o.recipe && typeof o.recipe === "object") o.recipe.source = { type: "text" };
    return o;
  });
  const result: ImportResult = r.hasRecipe && r.recipe
    ? { ...r, recipe: { ...r.recipe, source } }
    : { ...r, hasRecipe: false, recipe: null };
  return { result, via, provider: ai.name, model: out.model };
}

/** AI가 이미 일을 해 요금이 나간 뒤의 실패로 표시한다 (하루 사용량을 돌려주지 않는다) */
function spent(e: unknown): unknown {
  if (e instanceof GenerationError) e.billed = true;
  return e;
}

/**
 * Gemini에 영상을 보여 준다. 무료 등급은 모델이 붐비거나(503) 모델별 한도에 자주 걸려서, 그때는 다음 모델로 한 번 더 한다
 */
async function runGeminiVideo(env: ImportEnv, apiKey: string, parts: AiPart[], source: RecipeSource, via: ImportVia, f: typeof fetch): Promise<ImportResponse> {
  const models = [...new Set([env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL, env.GEMINI_FALLBACK_MODEL].filter((m): m is string => !!m))];
  for (let i = 0; ; i++) {
    try {
      return await runImport(geminiProvider({ apiKey, model: models[i], fetch: f }), parts, source, via);
    } catch (e) {
      const retry = e instanceof GenerationError && (e.code === "ai_busy" || e.code === "ai_quota" || e.code === "model_missing");
      if (!retry || i + 1 >= models.length) throw e;
      console.warn(JSON.stringify({ route: "video", model: models[i], next: models[i + 1], code: (e as GenerationError).code }));
    }
  }
}

/** 리다이렉트를 따라가되 매번 안전한 주소인지 확인한다 */
async function safeFetch(url: string, f: typeof fetch, init: RequestInit = {}): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    if (!isSafePublicUrl(current)) throw new GenerationError("열 수 없는 주소입니다", 400);
    const res = await f(current, { ...init, redirect: "manual", signal: AbortSignal.timeout(12_000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location")!, current).toString();
      continue;
    }
    return res;
  }
  throw new GenerationError("리다이렉트가 너무 많습니다", 502);
}

type YtInfo = { title: string | null; channel: string | null; description: string | null };

async function youtubeInfo(id: string, apiKey: string | undefined, f: typeof fetch): Promise<YtInfo> {
  if (apiKey) {
    try {
      const r = await f(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${id}&key=${encodeURIComponent(apiKey)}`, { signal: AbortSignal.timeout(10_000) });
      if (r.ok) {
        const j = (await r.json()) as { items?: { snippet?: { title?: string; description?: string; channelTitle?: string } }[] };
        const sn = j.items?.[0]?.snippet;
        if (sn) return { title: sn.title ?? null, channel: sn.channelTitle ?? null, description: sn.description ?? null };
        throw new GenerationError("유튜브 영상을 찾을 수 없습니다 (비공개이거나 삭제된 영상)", 404);
      }
    } catch (e) { if (e instanceof GenerationError) throw e; /* 아래 방식으로 다시 시도 */ }
  }
  let info: YtInfo = { title: null, channel: null, description: null };
  try {
    const r = await f(`https://www.youtube.com/watch?v=${id}&hl=ko`, { headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9" }, signal: AbortSignal.timeout(12_000) });
    if (r.ok) info = youtubePageInfo(await readLimited(r, 1_500_000));
  } catch { /* 무시하고 oEmbed 로 제목만이라도 */ }
  if (!info.title) {
    try {
      const r = await f(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal: AbortSignal.timeout(8_000) });
      if (r.ok) { const j = (await r.json()) as { title?: string; author_name?: string }; info = { ...info, title: j.title ?? null, channel: info.channel ?? j.author_name ?? null }; }
    } catch { /* 제목도 없으면 아래에서 안내 */ }
  }
  return info;
}

/** AI·페이지 읽기 없이 바로 알 수 있는 거절 (사용량을 쓰기 전에 부른다) */
export function precheckImportUrl(rawUrl: string): void {
  const url = rawUrl.trim();
  if (!isSafePublicUrl(url)) throw new GenerationError("열 수 없는 주소입니다 (http/https 공개 주소만 가능)", 400);
  // 인스타는 게시물 주소(/p/, /reel/, 공유 버튼 주소)만 읽어 볼 수 있다 (프로필·스토리는 로그인해야 보인다)
  if (linkKind(url) === "instagram" && !instagramShortcode(url) && !isInstagramShare(url)) throw instagramBlocked("게시물 주소가 아니에요");
}

/** 인스타 게시물을 서버가 읽지 못했을 때: 앱은 캡션 붙여넣기·화면 녹화 화면으로 넘어간다.
 *  billed: AI 웹 읽기까지 해 봐서 요금이 나갔다 (하루 사용량을 돌려주지 않는다) */
const instagramBlocked = (why = "인스타그램이 이 게시물 내용을 보여 주지 않았어요", billed = false) => {
  const e = new GenerationError(`${why}. 캡션을 복사해 붙여넣거나, 영상을 화면 녹화해 올려 주세요.`, 422, "instagram");
  e.billed = billed;
  return e;
};

export async function importFromUrl(env: ImportEnv, rawUrl: string, f: typeof fetch = lazyFetch): Promise<ImportResponse> {
  const url = rawUrl.trim();
  precheckImportUrl(url);
  const kind = linkKind(url);

  if (kind === "youtube") {
    const id = youtubeId(url)!;
    const canonical = `https://www.youtube.com/watch?v=${id}`;
    const info = await youtubeInfo(id, env.YOUTUBE_API_KEY, f);
    const source: RecipeSource = { type: "youtube", url: canonical, ...(info.channel ? { channel: info.channel } : {}), ...(info.title ? { title: info.title } : {}) };
    const header = `유튜브 영상\n제목: ${info.title ?? "(알 수 없음)"}\n채널: ${info.channel ?? "(알 수 없음)"}`;
    let first: ImportResponse | null = null;
    if (info.description && info.description.trim().length >= 20) {
      const parts: AiPart[] = [{ type: "text", text: `${header}\n\n설명란:\n${info.description.slice(0, 12000)}` }];
      first = await runImport(importAi(env, parts), parts, source, "youtube_description");
      if (first.result.hasRecipe) return first;
    }
    // 설명란에 레시피가 없으면 영상 자체를 본다 (Gemini 키가 있을 때만)
    if (env.GEMINI_API_KEY) {
      try {
        const video = await runGeminiVideo(env, env.GEMINI_API_KEY, [{ type: "youtube", url: canonical }, { type: "text", text: `${header}\n\n영상에서 보여 주는 요리의 재료와 조리 순서를 정리해 주세요.` }], source, "youtube_video", f);
        if (video.result.hasRecipe || !first) return video;
      } catch (e) {
        // 영상 분석이 실패해도 (긴 영상, 무료 한도 등) 설명란 결과나 "못 찾음" 안내는 돌려준다
        console.warn("youtube video analysis failed", e instanceof Error ? e.message : e);
        if (!first) {
          return {
            result: { hasRecipe: false, reason: `영상을 분석하지 못했어요${e instanceof GenerationError ? ` (${e.message})` : ""}`, dishName: info.title, recipe: null },
            // model 이 비면 하루 사용량을 돌려준다: AI가 답하다 잘렸거나 거절한 것은 쓴 것이다
            via: "youtube_video", provider: "gemini", model: e instanceof GenerationError && e.billed ? "gemini" : "",
          };
        }
      }
    }
    if (first) return first;
    return {
      result: { hasRecipe: false, reason: info.title ? "설명란에 레시피가 없어 영상을 읽지 못했어요" : "영상 정보를 가져오지 못했어요", dishName: info.title, recipe: null },
      via: "youtube_description", provider: "gemini", model: "",
    };
  }

  if (kind === "instagram") return importInstagram(env, url, f);

  // 블로그·레시피 사이트
  const target = kind === "naver_blog" ? naverBlogMobileUrl(url) ?? url : url;
  const ai = selectProvider(env);   // 웹 읽기 도구는 기본 모델로
  /** Worker가 못 읽은 페이지는 Claude가 직접 읽게 한다 (Claude 웹 읽기 도구). Gemini면 그냥 실패를 알린다 */
  const viaClaude = async (why: GenerationError): Promise<ImportResponse> => {
    if (!ai.research) throw why;
    let r: Awaited<ReturnType<NonNullable<typeof ai.research>>>;
    try {
      r = await ai.research({
        system: PAGE_READ_PROMPT,
        prompt: `이 주소의 레시피를 읽어 주세요: ${target}${target !== url ? `\n(원래 주소: ${url})` : ""}`,
        searches: 0, fetches: 2, maxTokens: 6000,
      });
    } catch (e) {
      console.warn("claude web_fetch failed", e instanceof Error ? e.message : e);
      throw e instanceof GenerationError && e.billed ? spent(why) : why;
    }
    // 여기부터는 AI가 웹을 읽어 요금이 나갔다: 못 찾았거나 정리에 실패해도 사용량을 돌려주지 않는다
    if (r.text.replace(/\s/g, "").length < 40 || /^레시피 없음/.test(r.text.trim())) throw spent(why);
    const parts: AiPart[] = [{ type: "text", text: `웹 페이지 (AI가 직접 읽음)\n주소: ${url}\n\n${r.text.slice(0, 15000)}` }];
    try { return await runImport(importAi(env, parts), parts, { type: "web", url }, "page"); } catch (e) { throw spent(e); }
  };
  let res: Response;
  try {
    res = await safeFetch(target, f, { headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9", Accept: "text/html,application/xhtml+xml" } });
  } catch (e) {
    if (e instanceof GenerationError && e.status === 400) throw e;
    return viaClaude(new GenerationError("페이지를 열지 못했습니다. 주소를 확인하거나 본문을 복사해 붙여넣어 주세요.", 502, "fetch_failed"));
  }
  if (!res.ok) return viaClaude(new GenerationError(`페이지를 열지 못했습니다 (${res.status}). 본문을 복사해 붙여넣어 주세요.`, 502, "fetch_failed"));
  const ct = res.headers.get("content-type") ?? "";
  if (ct && !/html|text\/plain/i.test(ct)) throw new GenerationError("웹 페이지가 아닌 주소입니다", 422, "not_html");
  let html: string;
  // 머리글만 보내고 멈추는 느린 페이지: "서버 오류"가 아니라 못 연 페이지로 다룬다
  try { html = await readLimited(res, 2_000_000); }
  catch { return viaClaude(new GenerationError("페이지가 너무 느려 다 읽지 못했어요. 본문을 복사해 붙여넣어 주세요.", 502, "fetch_failed")); }
  const title = metaContent(html, "og:title") ?? (/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() || null);
  const source: RecipeSource = { type: "web", url, ...(title ? { title } : {}) };
  const ld = jsonLdRecipeText(html);
  const text = ld ?? [metaContent(html, "og:description"), htmlToText(html, 15000)].filter(Boolean).join("\n\n");
  // 구조화된 레시피(JSON-LD)는 짧아도 완전하다. 일반 본문만 최소 길이를 본다
  if (!ld && text.replace(/\s/g, "").length < 60) {
    return viaClaude(new GenerationError("페이지에서 글을 찾지 못했어요. 본문을 복사해 붙여넣거나 스크린샷을 올려 주세요.", 422, "empty_page"));
  }
  const parts: AiPart[] = [{ type: "text", text: `웹 페이지\n제목: ${title ?? "(없음)"}\n주소: ${url}\n\n${ld ? "구조화된 레시피 정보:\n" : "본문:\n"}${text}` }];
  return runImport(importAi(env, parts), parts, source, ld ? "jsonld" : "page");
}

/** 영상을 통째로 볼 때의 부탁 (말소리 + 화면 글자 + 보이는 재료·동작) */
const VIDEO_READ_PROMPT = `캡션에 레시피가 없어서 영상을 직접 봐야 해요. 영상의 말소리(내레이션·설명)를 받아 적듯 듣고, 화면 글자·자막과 보이는 재료·동작까지 함께 써서 재료와 조리 순서를 정리해 주세요. 말이나 화면 글자로 나온 양은 그대로 옮기고, 보이기만 하는 양은 크기로 어림해 note에 "추정"이라고 적어 주세요. 영상에 없는 재료·단계는 넣지 마세요. 말소리에도 화면에도 레시피가 없고 요리하는 과정도 보이지 않으면(먹는 모습·식당·완성된 음식만) hasRecipe false 로 두세요.`;

/**
 * 서버가 한 번에 받는 영상 크기. Worker 메모리(128MB) 안에서 한 벌만 들고 있도록 50MB까지.
 * 더 큰 화면 녹화는 앱이 올리지 않고 장면 사진으로 본다 (앱의 MAX_VIDEO_UPLOAD 와 같은 값)
 */
export const MAX_UPLOAD_VIDEO = 50_000_000;

/**
 * 흐름을 끝까지 읽되 max 를 넘으면 바로 끊고 null. 길이(expected)를 알면 그 크기로 한 번만 잡아 복사본을 만들지 않는다
 */
export async function readCapped(body: ReadableStream<Uint8Array>, max: number, expected?: number | null): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const fixed = expected != null && expected > 0 && expected <= max ? new Uint8Array(expected) : null;
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.byteLength > (fixed ? fixed.byteLength : max)) { await reader.cancel().catch(() => {}); return null; }
      if (fixed) fixed.set(value, n); else chunks.push(value);
      n += value.byteLength;
    }
  } finally { reader.releaseLock(); }
  // 말한 크기보다 덜 왔으면 끝까지 받지 못한 것
  if (fixed) return n === fixed.byteLength ? fixed : null;
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out;
}

/**
 * 영상 하나를 Gemini에 통째로 보여 레시피를 찾는다: 말소리를 받아 적고, 화면 글자·자막과 동작을 함께 본다.
 * Gemini 키가 없으면 null (앱은 예전처럼 장면 사진으로 본다)
 */
async function watchVideo(
  env: ImportEnv, video: { bytes: Uint8Array; type: string }, intro: string, source: RecipeSource, via: ImportVia, f: typeof fetch,
): Promise<ImportResponse | null> {
  if (!env.GEMINI_API_KEY) return null;
  const type = geminiVideoType(video.type);
  if (!type) throw new GenerationError("이 영상 형식은 AI가 읽지 못해요", 415, "video_type");
  const file = await geminiUploadVideo(env.GEMINI_API_KEY, video.bytes, type, f);
  const parts: AiPart[] = [{ type: "file", uri: file.uri, mediaType: file.mediaType }, { type: "text", text: `${intro}\n\n${VIDEO_READ_PROMPT}` }];
  // 모델을 바꿔 다시 할 때도 올린 파일은 그대로 쓰고, 끝나면 한 번 지운다
  try {
    return await runGeminiVideo(env, env.GEMINI_API_KEY, parts, source, via, f);
  } finally {
    await file.remove();
  }
}

/** 앱이 올린 영상(화면 녹화·저장한 릴스)을 소리까지 들으며 읽는다. text 는 함께 붙여 넣은 캡션 */
export async function importFromVideo(
  env: ImportEnv, video: { bytes: Uint8Array; type: string }, input: { text?: string | null; url?: string | null }, f: typeof fetch = lazyFetch,
): Promise<ImportResponse> {
  if (!env.GEMINI_API_KEY) throw new GenerationError("영상을 소리까지 읽으려면 AI 서버에 Gemini 키가 필요해요", 501, "no_video_ai");
  const text = input.text?.trim() ?? "";
  const isInsta = !!input.url && linkKind(input.url) === "instagram";
  const source: RecipeSource = { type: isInsta ? "instagram" : "text", ...(input.url && isSafePublicUrl(input.url) ? { url: input.url } : {}) };
  const intro = `${isInsta ? "인스타그램 게시물 영상" : "요리 영상"}${text ? `\n\n함께 적힌 글:\n${text.slice(0, 8000)}` : ""}`;
  return (await watchVideo(env, video, intro, source, isInsta ? "instagram_video" : "video", f))!;
}

/**
 * 인스타 공개 게시물: 퍼가기 페이지의 캡션(+ 캡션이 짧으면 표지 사진)으로 레시피를 찾는다.
 * 서버가 막히면 Claude 웹 읽기로 한 번 더 (실제로 인스타 페이지를 읽었을 때만 믿는다).
 * 막힌 것을 알면 10분 동안은 바로 안내로 넘어간다. 못 읽으면 422 instagram.
 */
async function importInstagram(env: ImportEnv, rawUrl: string, f: typeof fetch): Promise<ImportResponse> {
  if ((env.INSTAGRAM_EMBED ?? "").trim().toLowerCase() === "off") throw instagramBlocked("인스타 게시물 읽기를 꺼 두었어요");
  const [serverBlocked, aiBlocked] = await Promise.all([igBlockedNow(env.USAGE, "server"), igBlockedNow(env.USAGE, "ai")]);
  // 서버 읽기도 AI 웹 읽기도 막혀 있으면 아무것도 묻지 않고 바로 안내
  if (serverBlocked && aiBlocked) throw instagramBlocked();
  // 서버가 막혀 있으면 인스타에 아무것도 묻지 않는다 (공유 주소 풀기도). 못 푼 공유 주소는 그대로 Claude에게 준다
  let url = rawUrl, blocked = serverBlocked;
  if (!serverBlocked) ({ url, blocked } = await resolveInstagramUrl(rawUrl, f));
  const code = instagramShortcode(url);
  if (!code && !isInstagramShare(url)) throw instagramBlocked("게시물 주소를 찾지 못했어요");
  let post: Awaited<ReturnType<typeof instagramPost>>["post"] = null, missing = false;
  if (code && !blocked) ({ post, blocked, missing } = await instagramPost(url, f));
  const source: RecipeSource = { type: "instagram", url: rawUrl, ...(post?.username ? { channel: post.username } : {}) };
  const header = `인스타그램 게시물${post?.username ? `\n작성자: @${post.username}` : ""}\n주소: ${url}`;
  if (post) {
    const shortCaption = (post.caption ?? "").replace(/\s/g, "").length < 40;
    const video = post.video ? { caption: post.caption } : undefined;
    if (post.video) await rememberInstagramVideo(env.USAGE, post.shortcode, post.video);
    // 릴스인데 캡션이 짧으면 레시피는 영상 안에 있다: Gemini가 있으면 서버가 영상을 받아 소리와 화면을 함께 본다.
    // 못 보거나 못 찾으면 AI를 더 부르지 않고 앱에게 영상 장면을 보내 달라고 한다 (예전 흐름)
    if (video && shortCaption) {
      if (env.GEMINI_API_KEY && post.video) {
        try {
          const v = await fetchInstagramVideo(post.video, f);
          const bytes = v ? await readCapped(v.body, MAX_VIDEO, v.length) : null;
          if (v && bytes) {
            const intro = `${header}${post.caption ? `\n\n캡션(짧음):\n${post.caption}` : ""}`;
            const watched = await watchVideo(env, { bytes, type: v.type }, intro, source, "instagram_video", f);
            console.log(JSON.stringify({ route: "instagram", step: "video", bytes: bytes.byteLength, hasRecipe: !!watched?.result.hasRecipe }));
            if (watched?.result.hasRecipe) return { ...watched, video };
          }
        } catch (e) {
          console.warn("instagram video analysis failed", e instanceof Error ? e.message : e);
        }
      }
      return { result: { hasRecipe: false, reason: "캡션이 짧아 영상을 보고 찾아야 해요", dishName: null, recipe: null }, via: "instagram_caption", provider: selectProvider(env).name, model: "", video };
    }
    const parts: AiPart[] = [];
    // 캡션이 짧거나 없으면 표지 사진의 글자(재료·양)를 함께 본다
    if (post.image && shortCaption) {
      const img = await fetchInstagramImage(post.image, f);
      if (img) parts.push({ type: "image", mediaType: img.mediaType, data: img.data });
    }
    if (post.caption || parts.length) {
      parts.push({ type: "text", text: `${header}\n\n${post.caption ? `캡션:\n${post.caption}` : "(캡션 없음, 표지 사진만)"}` });
      const r = await runImport(importAi(env, parts), parts, source, "instagram_caption");
      // 긴 캡션에도 레시피가 없으면 앱이 영상을 더 볼 수 있게
      return video ? { ...r, video } : r;
    }
  }
  // 지워졌거나 비공개인 게시물: Claude에게 물어도 못 읽으니 돈 들이지 않고 안내 (막힘으로 기억하지도 않는다)
  if (missing) throw instagramBlocked("게시물을 찾지 못했어요. 지워졌거나 비공개 게시물일 수 있어요");
  if (blocked && !serverBlocked) await markInstagramBlocked(env.USAGE, "server");
  // 서버에서 못 읽었으면 Claude가 퍼가기 페이지를 직접 읽어 본다 (Claude일 때만, 최근에 Claude도 못 읽었으면 건너뛴다). 인스타 페이지를 실제로 읽은 경우만 믿는다
  if (aiBlocked) throw instagramBlocked();
  const ai = selectProvider(env);
  if (!ai.research) throw instagramBlocked();
  let r: Awaited<ReturnType<NonNullable<typeof ai.research>>>;
  try {
    r = await ai.research({
      system: PAGE_READ_PROMPT,
      prompt: `이 인스타그램 게시물의 캡션에 있는 레시피를 읽어 주세요: ${code ? `https://www.instagram.com/p/${code}/embed/captioned/` : url}`,
      searches: 0, fetches: 1, maxTokens: 4000,
    });
  } catch (e) {
    console.warn("claude instagram fetch failed", e instanceof Error ? e.message : e);
    throw instagramBlocked(undefined, e instanceof GenerationError && e.billed);
  }
  const readInstagram = r.sources.some((x) => { try { return /(^|\.)instagram\.com$/i.test(new URL(x.url).hostname); } catch { return false; } });
  if (!readInstagram || r.text.replace(/\s/g, "").length < 40 || /^레시피 없음/.test(r.text.trim())) {
    if (!readInstagram) await markInstagramBlocked(env.USAGE, "ai");
    throw instagramBlocked(undefined, true);
  }
  const parts: AiPart[] = [{ type: "text", text: `${header}\n\n(AI가 직접 읽은 캡션)\n${r.text.slice(0, 8000)}` }];
  try { return await runImport(importAi(env, parts), parts, source, "instagram_caption"); } catch (e) { throw spent(e); }
}

/**
 * 인스타 릴스 영상 파일을 받아 그대로 흘려보낸다 (앱이 장면을 뽑아 /import/text 로 보낸다).
 * 앱이 준 영상 주소는 쓰지 않고, 게시물 주소로 이 서버가 직접 찾은 인스타 CDN 주소만 받는다
 */
export async function instagramVideo(env: ImportEnv, rawUrl: string, f: typeof fetch = lazyFetch): Promise<{ body: ReadableStream<Uint8Array>; type: string; length: number | null }> {
  if ((env.INSTAGRAM_EMBED ?? "").trim().toLowerCase() === "off") throw instagramBlocked("인스타 게시물 읽기를 꺼 두었어요");
  if (await igBlockedNow(env.USAGE, "server")) throw instagramBlocked();
  const { url, blocked } = await resolveInstagramUrl(rawUrl, f);
  if (blocked) { await markInstagramBlocked(env.USAGE, "server"); throw instagramBlocked(); }
  const code = instagramShortcode(url);
  if (!code) throw instagramBlocked("게시물 주소를 찾지 못했어요");
  // 방금 링크 가져오기에서 찾은 주소가 있으면 퍼가기 페이지를 다시 열지 않는다 (만료됐으면 다시 찾는다)
  const remembered = await recallInstagramVideo(env.USAGE, code);
  const first = remembered ? await fetchInstagramVideo(remembered, f) : null;
  if (first) return first;
  const r = await instagramPost(url, f);
  if (r.blocked) await markInstagramBlocked(env.USAGE, "server");
  const v = r.post?.video ? await fetchInstagramVideo(r.post.video, f) : null;
  if (!v) throw instagramBlocked("이 게시물의 영상을 받지 못했어요");
  return v;
}

export async function importFromText(env: ImportEnv, input: { text?: string | null; images?: { mediaType: ImageMediaType; data: string }[]; url?: string | null; frames?: boolean }): Promise<ImportResponse> {
  const images = input.images ?? [];
  const text = input.text?.trim() ?? "";
  const isInsta = !!input.url && linkKind(input.url) === "instagram";
  const source: RecipeSource = {
    type: isInsta ? "instagram" : images.length > 0 && !text ? "photo" : "text",
    ...(input.url && isSafePublicUrl(input.url) ? { url: input.url } : {}),
  };
  const parts: AiPart[] = [
    ...images.map((im) => ({ type: "image" as const, mediaType: im.mediaType, data: im.data })),
    { type: "text", text: [
      isInsta ? "인스타그램 게시물" : images.length && !text ? "레시피 사진" : "붙여넣은 글",
      input.frames && images.length
        ? `\n위 사진 ${images.length}장은 요리 영상에서 일정한 간격으로 뽑은 장면이에요 (시간 순서). 화면 글자·자막·보이는 재료와 동작으로 재료와 순서를 정리해 주세요. 소리는 들을 수 없어요. 글자 없이 만드는 모습만 나오는 영상이면, 장면에 보이는 재료와 순서만 옮기고 양은 보이는 크기로 어림해 note에 "추정"이라고 적어 주세요. 장면에 없는 재료·단계는 넣지 마세요. 화면 글자에도 레시피가 없고 요리하는 과정도 보이지 않으면(먹는 모습·식당·완성된 음식만) hasRecipe false 로 두세요.`
        : "",
      text ? `\n${text.slice(0, 8000)}` : `\n사진 ${images.length}장`,
    ].join("") },
  ];
  return runImport(importAi(env, parts), parts, source, images.length && !text ? "photo" : "caption");
}
