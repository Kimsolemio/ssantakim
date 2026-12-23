import { useEffect, useId, useRef, useState } from "react";
import { Camera, ClipboardPaste, Film, Plus, X } from "lucide-react";
import type { ImportResult, RecipeDraft } from "@cook/shared";
import { FullScreen } from "../../components/FullScreen";
import { AiNotice } from "../../components/AiNotice";
import { Button } from "../../components/ui/Button";
import { Banner } from "../../components/ui/Banner";
import { Field, TextArea, TextField, inputBase } from "../../components/ui/Field";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { AiProgress } from "../../components/ui/Ai";
import { callWorker, callWorkerBlob, noVideoAi, uploadWorker, videoAiAvailable, workerConfigured, ApiError } from "../../lib/api";
import { prepareImage, type PreparedImage } from "../../lib/image";
import { extractFrames } from "../../lib/videoFrames";
import { firstUrl, type SharedPayload } from "../../lib/share";

/** video: 인스타 릴스라 영상을 받아 장면으로 더 볼 수 있다 (caption 은 장면과 함께 보낸다) */
type ImportResponse = { result: ImportResult; via: string; provider: string; model: string; video?: { caption: string | null } };
type Mode = "link" | "paste";
type Info = { title: string; body?: string };
/** 올린 사진 한 장 (frame: 영상에서 뽑은 장면) */
type Shot = PreparedImage & { frame?: boolean };

const isYoutube = (u: string) => /(^|\.)(youtube\.com|youtu\.be)$/i.test((() => { try { return new URL(u).hostname; } catch { return ""; } })());
const VIA_LABEL: Record<string, string> = {
  youtube_description: "유튜브 설명란에서 찾았어요", youtube_video: "유튜브 영상을 보고 정리했어요", jsonld: "레시피 사이트 정보를 읽었어요",
  page: "페이지 본문에서 찾았어요", caption: "붙여넣은 글에서 찾았어요", photo: "사진에서 읽었어요",
  instagram_caption: "인스타 캡션에서 찾았어요",
  instagram_video: "인스타 영상의 말소리와 화면 글자를 보고 정리했어요", video: "영상의 말소리와 화면 글자를 보고 정리했어요",
};
/** 사진·영상 장면을 합쳐 한 번에 보낼 수 있는 수 (서버도 12장·9MB까지 받는다) */
const MAX_IMAGES = 12;
/** 직접 올리는 사진은 4장까지 (한 장이 커서) */
const MAX_PHOTOS = 4;
/** 영상 하나에서 뽑는 장면 수 (비슷한 장면은 빼서 더 적을 수 있다) */
const VIDEO_FRAMES = 12;
const MODES: { value: Mode; label: string }[] = [{ value: "link", label: "링크" }, { value: "paste", label: "캡션·사진" }];
const LINK_STEPS = ["페이지를 읽는 중…", "레시피를 찾는 중…", "재료와 순서를 정리하는 중…"];
const PASTE_STEPS = ["글과 사진을 읽는 중…", "레시피를 찾는 중…", "재료와 순서를 정리하는 중…"];
/** 인스타 릴스 영상을 받아 장면을 보는 동안 */
const REEL_STEPS = ["영상을 받는 중…", "장면을 고르는 중…", "재료와 순서를 정리하는 중…"];
const REEL_NOTE = "인스타 영상 장면을 보고 정리했어요";
/** 서버가 통째로 받는 영상 크기 (Worker의 MAX_UPLOAD_VIDEO 와 같은 값). 더 크면 올리지 않고 장면 사진으로 */
const MAX_VIDEO_UPLOAD = 50_000_000;
/** 서버(Gemini)가 읽는 영상 형식 (Worker의 geminiVideoType 과 같은 목록). 다른 형식은 올리지 않고 장면 사진으로 */
const VIDEO_TYPES = new Set(["video/mp4", "video/mpeg", "video/mov", "video/quicktime", "video/avi", "video/x-msvideo", "video/x-flv", "video/mpg", "video/webm", "video/wmv", "video/x-ms-wmv", "video/3gpp", "video/3gpp2"]);
/** 영상과 함께 주소 뒤에 붙여 보내는 글의 길이 (주소가 너무 길면 서버가 받지 않는다) */
const VIDEO_TEXT_MAX = 1000;
/** 우리 서버의 한도(1분·하루): 장면 사진으로 다시 물어도 같은 한도라 멈춘다. Gemini 무료 한도(ai_quota)는 장면 사진으로 넘어간다 */
const OUR_LIMITS = new Set(["rate_limited", "daily_user", "daily_total"]);
/** 올린 영상을 통째로(소리까지) 보는 동안 */
const VIDEO_STEPS = ["영상을 올리는 중…", "말소리와 화면 글자를 읽는 중…", "재료와 순서를 정리하는 중…"];
const TO_PASTE: Info = { title: "캡션을 붙여넣거나 스크린샷을 올려 주세요" };
/** 인스타 캡션에 레시피가 없을 때: 영상 속 화면 글자를 읽게 한다 */
const INSTA_VIDEO: Info = { title: "캡션에는 레시피가 없어요", body: "릴스를 소리와 함께 화면 녹화해 '동영상'으로 올리면 말소리와 화면 속 글자를 읽어 볼게요" };
/** 릴스 영상을 받아 봤는데도 못 찾았을 때 */
const REEL_MISS: Info = { title: "영상에서도 레시피를 찾지 못했어요", body: "캡션을 붙여넣거나 레시피가 보이는 화면을 캡처해 올려 주세요" };
/** 릴스 영상을 받지 못했을 때 */
const REEL_FAIL: Info = { title: "영상을 받아 오지 못했어요", body: "릴스를 소리와 함께 화면 녹화해 '동영상'으로 올리면 말소리와 장면을 읽어 볼게요" };

/** 서버 문장 "A했어요. B해 주세요." → 제목 A, 본문 B */
function splitMessage(msg: string): Info {
  const m = msg.match(/^(.+?[.!?])\s+(.+)$/);
  return m ? { title: m[1].replace(/\.$/, ""), body: m[2] } : { title: msg };
}

type Props = {
  initial?: SharedPayload | null;
  onClose: () => void;
  onResult: (draft: RecipeDraft, note: string) => void;
  /** 레시피를 못 찾았을 때: 요리 이름으로 AI 레시피 만들기 */
  onMakeWithAi: (dish: string) => void;
};

/** 유튜브·블로그 링크, 인스타 캡션·스크린샷, 요리책 사진 → 레시피 */
export function ImportSheet({ initial, onClose, onResult, onMakeWithAi }: Props) {
  const startUrl = initial?.url ?? "";
  const [mode, setMode] = useState<Mode>(!startUrl && initial?.text ? "paste" : "link");
  const [url, setUrl] = useState(startUrl);
  const [text, setText] = useState(initial?.text && initial.text !== startUrl ? initial.text.replace(startUrl, "").trim() : "");
  const [images, setImages] = useState<Shot[]>([]);
  const photos = images.filter((i) => !i.frame).length;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** 주소 칸 바로 아래 오류 (형식·붙여넣기 권한) */
  const [urlErr, setUrlErr] = useState<string | null>(null);
  /** 서버가 이 페이지를 못 읽었을 때 (링크 탭) */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  /** 동영상에서 장면을 뽑는 중 */
  const [framing, setFraming] = useState(false);
  /**
   * 마지막으로 올린 영상 파일과 그 영상에서 뽑은 장면들 (서버에 Gemini가 있으면 장면 사진 대신 영상을 통째로 보내 소리까지 읽는다).
   * 칸에 그 영상의 장면만 있을 때만 쓴다 (사진을 더 넣었거나 다른 영상도 올렸으면 장면 사진으로 한꺼번에)
   */
  const [video, setVideo] = useState<{ file: File; frames: Set<string> } | null>(null);
  const [miss, setMiss] = useState<ImportResult | null>(null);
  /** 진행 문구를 바꿔 보일 때 (인스타 릴스 영상 보기) */
  const [steps, setSteps] = useState<string[] | null>(null);
  const [srcOpen, setSrcOpen] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const urlId = useId();
  const canPaste = typeof navigator !== "undefined" && "clipboard" in navigator;

  // 닫을 때 그때까지 올린 사진 미리보기를 모두 정리한다
  const imagesRef = useRef<Shot[]>([]);
  imagesRef.current = images;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true; // 개발 모드는 한 번 내렸다 다시 올린다
    return () => { alive.current = false; abort.current?.abort(); imagesRef.current.forEach((i) => URL.revokeObjectURL(i.previewUrl)); };
  }, []);
  /** 자리를 넘는 사진은 미리보기를 지우고 버린다 */
  const addShots = (next: Shot[]) => setImages((l) => {
    const merged = [...l, ...next];
    merged.slice(MAX_IMAGES).forEach((i) => URL.revokeObjectURL(i.previewUrl));
    return merged.slice(0, MAX_IMAGES);
  });

  const clearNotes = () => { setErr(null); setUrlErr(null); setUnreadable(null); setMiss(null); };
  const switchMode = (m: Mode) => { setMode(m); clearNotes(); };
  const toPaste = (message: Info | null) => { switchMode("paste"); setInfo(message); };

  /** link: 링크로 가져왔을 때 그 주소 (인스타 릴스면 영상을 이어서 본다) */
  const handle = (res: ImportResponse, link?: string) => {
    if (res.result.hasRecipe && res.result.recipe) onResult(res.result.recipe, VIA_LABEL[res.via] ?? "");
    else if (res.video && link) void readReel(link, res.video.caption);
    else if (res.via === "instagram_caption") { toPaste(INSTA_VIDEO); setMiss(res.result); }
    else setMiss(res.result);
  };

  /** 인스타 릴스: 서버를 거쳐 영상을 받아 장면을 뽑고, 캡션과 함께 정리를 맡긴다 */
  const readReel = async (link: string, caption: string | null) => {
    setBusy(true); clearNotes(); setSteps(REEL_STEPS);
    const ctl = new AbortController();
    abort.current = ctl;
    let frames: PreparedImage[] = [];
    let gotFrames = false;
    try {
      const blob = await callWorkerBlob("/import/instagram-video", { url: link }, ctl.signal);
      frames = await extractFrames(new File([blob], "reel.mp4", { type: blob.type || "video/mp4" }), VIDEO_FRAMES, ctl.signal);
      gotFrames = true;
      if (ctl.signal.aborted || !alive.current) return;
      const res = await callWorker<ImportResponse>("/import/text", {
        text: caption?.trim() || null, url: link, frames: true,
        images: frames.map((i) => ({ mediaType: i.mediaType, data: i.data })),
      }, ctl.signal);
      if (!alive.current) return;
      if (res.result.hasRecipe && res.result.recipe) onResult(res.result.recipe, REEL_NOTE);
      else { toPaste(REEL_MISS); setMiss(res.result); }
    } catch (e) {
      if (ctl.signal.aborted || !alive.current) return;
      // 영상을 못 받았거나 못 열면 화면 녹화로. 끊김·한도·정리 단계 오류는 그대로 알린다
      const limit = e instanceof ApiError && (e.code === "offline" || e.status === 429 || e.status === 401);
      if (!gotFrames && !limit) toPaste(REEL_FAIL);
      else setErr(e instanceof ApiError ? e.message : "가져오지 못했습니다");
    } finally {
      frames.forEach((i) => URL.revokeObjectURL(i.previewUrl));
      if (alive.current) { setBusy(false); setSteps(null); }
    }
  };

  const run = async <T,>(path: string, body: unknown): Promise<T | null> => {
    setBusy(true); clearNotes();
    abort.current = new AbortController();
    try { return await callWorker<T>(path, body, abort.current.signal); }
    catch (e) {
      // 취소는 입력 화면으로 조용히 돌아간다
      if (abort.current?.signal.aborted) return null;
      if (e instanceof ApiError && e.code === "instagram") toPaste(splitMessage(e.message));
      else if (e instanceof ApiError && (e.code === "empty_page" || e.code === "fetch_failed" || e.code === "not_html") && mode === "link") setUnreadable(splitMessage(e.message).title);
      else setErr(e instanceof ApiError ? e.message : "가져오지 못했습니다");
      return null;
    } finally { setBusy(false); }
  };

  const importLink = async (u = url) => {
    const target = u.trim();
    if (!/^https?:\/\//i.test(target)) { setUrlErr("http:// 또는 https:// 로 시작하는 주소를 넣어 주세요"); return; }
    const res = await run<ImportResponse>("/import/url", { url: target });
    if (res) handle(res, target);
  };
  /**
   * 올린 영상을 통째로 보낸다. 결과가 오면 그 답, 서버가 영상을 못 보는 경우(Gemini 없음·너무 큼·오류)는 undefined 로 장면 사진에 넘기고,
   * 취소·한도·로그인 만료처럼 장면 사진으로도 안 될 때는 null 로 멈춘다
   */
  const importVideo = async (file: File): Promise<ImportResponse | null | undefined> => {
    setBusy(true); clearNotes(); setSteps(VIDEO_STEPS);
    const ctl = new AbortController();
    abort.current = ctl;
    let next = false;
    try {
      return await uploadWorker<ImportResponse>("/import/video", file, { text: text.trim().slice(0, VIDEO_TEXT_MAX), url: url.trim().slice(0, 2000) }, ctl.signal);
    } catch (e) {
      if (ctl.signal.aborted || !alive.current) return null;
      const stop = e instanceof ApiError && (e.code === "offline" || e.code === "cut_off" || e.status === 401 || (e.status === 429 && OUR_LIMITS.has(e.code ?? "")));
      if (stop) { setErr(e.message); return null; }
      if (e instanceof ApiError && e.code === "no_video_ai") noVideoAi();
      next = true;
      return undefined;
    } finally {
      // 장면 사진으로 이어 가면 진행 화면을 그대로 둔다 (입력 화면이 잠깐 비치지 않게)
      if (alive.current) { setSteps(null); if (!next) setBusy(false); }
    }
  };

  const importPaste = async () => {
    // 이 영상의 장면을 하나도 빼지 않고 그대로 올렸으면 먼저 영상을 통째로 (소리까지). 서버가 못 보면 아래의 장면 사진으로.
    // 장면을 뺐으면(보이기 싫은 장면일 수 있다) 영상 전체를 보내지 않는다
    // 함께 보낼 글이 길면 주소에 다 싣지 못해 잘린다: 글을 통째로 보내는 장면 사진 쪽으로
    const wholeVideo = !!video && text.trim().length <= VIDEO_TEXT_MAX && images.length === video.frames.size && images.every((i) => video.frames.has(i.previewUrl))
      && video.file.size <= MAX_VIDEO_UPLOAD && VIDEO_TYPES.has((video.file.type || "video/mp4").toLowerCase());
    if (video && wholeVideo) {
      // 서버에 묻는 동안에도 취소할 수 있게
      setBusy(true); clearNotes();
      const ctl = new AbortController();
      abort.current = ctl;
      const can = await videoAiAvailable();
      if (!alive.current) return;
      if (ctl.signal.aborted) { setBusy(false); return; }
      const r = can ? await importVideo(video.file) : undefined;
      if (r === null) return;
      if (r) { handle(r); return; }
    }
    const res = await run<ImportResponse>("/import/text", {
      text: text.trim() || null, url: url.trim() || null,
      images: images.map((i) => ({ mediaType: i.mediaType, data: i.data })),
      // 모두 영상 장면이면 "시간 순서 장면"이라고 알린다 (사진이 섞이면 알리지 않는다)
      ...(images.length && images.every((i) => i.frame) ? { frames: true } : {}),
    });
    if (res) handle(res);
  };

  // 공유로 링크가 들어왔으면 바로 가져온다 (인스타도: 공개 게시물이면 캡션을 읽어 본다).
  // 다음 틈으로 미뤄 두면, 개발 모드처럼 화면이 한 번 내려갔다 다시 올라와도 예약이 취소·재등록되어 정확히 한 번만 돈다
  useEffect(() => {
    if (!startUrl || !workerConfigured) return;
    const t = setTimeout(() => { void importLink(startUrl); }, 0);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    try {
      const room = Math.min(MAX_PHOTOS - photos, MAX_IMAGES - images.length);
      const next: Shot[] = [];
      // 한 장이 안 열려도 나머지는 넣는다
      let failed = 0, why = "";
      for (const f of Array.from(files).slice(0, room)) {
        try { next.push(await prepareImage(f)); } catch (e) { failed++; why = e instanceof Error ? e.message : ""; }
      }
      if (!alive.current) { next.forEach((i) => URL.revokeObjectURL(i.previewUrl)); return; }
      addShots(next);
      setMiss(null); setInfo(null);
      setErr(failed === 0 ? null : next.length ? `사진 ${failed}장은 열지 못해 빼고 넣었어요` : why || "사진을 처리하지 못했습니다");
    } finally { if (fileRef.current) fileRef.current.value = ""; }
  };

  const addVideo = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setFraming(true); setErr(null);
    try {
      const frames = await extractFrames(file, Math.min(VIDEO_FRAMES, MAX_IMAGES - imagesRef.current.length));
      if (!alive.current) { frames.forEach((i) => URL.revokeObjectURL(i.previewUrl)); return; }
      // 칸에 실제로 들어간 장면만 기억한다 (자리가 모자라 버린 장면은 빼고)
      const room = MAX_IMAGES - imagesRef.current.length;
      addShots(frames.map((f) => ({ ...f, frame: true })));
      setVideo({ file, frames: new Set(frames.slice(0, Math.max(0, room)).map((f) => f.previewUrl)) });
      setMiss(null); setInfo(null);
    } catch (e) { if (alive.current) setErr(e instanceof Error ? e.message : "영상을 처리하지 못했어요"); }
    finally { if (alive.current) setFraming(false); if (videoRef.current) videoRef.current.value = ""; }
  };

  const pasteFromClipboard = async () => {
    try { const t = await navigator.clipboard.readText(); if (t) { setUrl(firstUrl(t) ?? t.trim()); setUrlErr(null); setMiss(null); } }
    catch { setUrlErr("붙여넣기 권한이 없어요. 칸을 길게 눌러 붙여넣어 주세요."); }
  };

  // 배너는 한 화면에 하나 (위험 > 경고 > 정보)
  const banner = err ? (
    <Banner kind="danger" action={mode === "link" ? { label: "캡션·사진으로", onClick: () => toPaste(TO_PASTE) } : undefined}>{err}</Banner>
  ) : !workerConfigured ? (
    <Banner kind="warning" title="AI 서버가 아직 연결되지 않았어요">앱을 설치한 사람에게 알려 주세요</Banner>
  ) : mode === "link" && unreadable ? (
    <Banner kind="info" title="이 페이지는 읽을 수 없어요" action={{ label: "캡션·사진으로", onClick: () => toPaste(TO_PASTE) }}>{unreadable}</Banner>
  ) : mode === "paste" && info ? (
    <Banner kind="info" testId="import-info" title={info.title}>{info.body}</Banner>
  ) : null;

  // 못 찾아서 "AI로 만들기"를 보일 때는 하단 버튼을 숨긴다 (주 버튼 하나)
  const showFooter = !busy && !miss?.dishName;
  const footer = showFooter ? (
    <>
      <AiNotice className="mb-3" what={mode === "link" ? "링크의 글" : "붙여넣은 글과 사진"} kind={mode === "link" ? "link" : "default"} video={mode === "link"} />
      {mode === "link" ? (
        <Button ai block disabled={!url.trim() || !workerConfigured} onClick={() => importLink()}>가져오기</Button>
      ) : (
        <Button ai block disabled={(!text.trim() && images.length === 0) || !workerConfigured || framing} onClick={importPaste}>정리하기</Button>
      )}
    </>
  ) : undefined;

  return (
    <FullScreen title="레시피 가져오기" onClose={() => { abort.current?.abort(); onClose(); }}
      confirmClose={busy ? "레시피를 정리하는 중이에요. 그만둘까요?" : null} footer={footer}>
      {busy ? (
        <AiProgress key={steps ? "reel" : mode} messages={steps ?? (mode === "link" ? LINK_STEPS : PASTE_STEPS)}
          typical={steps ? "영상을 보면 30초~1분쯤 걸려요" : mode === "link" && isYoutube(url) ? "영상까지 보면 1분 넘게 걸려요" : "보통 15~40초"}
          onCancel={() => abort.current?.abort()} />
      ) : (
        <div className="pb-4">
          <SegmentedControl role="tab" label="가져올 곳" className="mx-5 mt-2" value={mode} options={MODES} onChange={switchMode} />

          {mode === "link" ? (
            <>
              <Field label="링크" error={urlErr} htmlFor={urlId} className="mx-5 mt-5">
                <div className="relative">
                  <input id={urlId} type="url" inputMode="url" placeholder="레시피가 있는 주소" value={url} aria-invalid={urlErr ? true : undefined}
                    onChange={(e) => { setUrl(e.target.value); setUrlErr(null); setMiss(null); }}
                    className={`${inputBase} h-12 bg-surface-2 ${canPaste ? "pr-[112px]" : ""} ${urlErr ? "border-danger" : ""}`} />
                  {canPaste && (
                    <button type="button" onClick={pasteFromClipboard}
                      className="absolute right-1 top-1/2 inline-flex h-11 -translate-y-1/2 items-center gap-1.5 rounded-control px-3 text-callout font-semibold text-accent active:bg-fill-pressed">
                      <ClipboardPaste size={18} aria-hidden />붙여넣기
                    </button>
                  )}
                </div>
              </Field>
              {banner && <div className="mx-5 mt-4">{banner}</div>}
            </>
          ) : (
            <>
              {banner && <div className="mx-5 mt-4">{banner}</div>}
              <TextArea wrapClass="mx-5 mt-4" minRows={5} placeholder="캡션이나 블로그 글을 붙여넣어 주세요" aria-label="캡션·본문" maxLength={8000} value={text}
                onChange={(e) => { setText(e.target.value.slice(0, 8000)); setMiss(null); }}
                helper={text.length > 7000 ? `${text.length.toLocaleString()} / 8,000자 · 재료와 순서만 남기면 더 정확해요` : undefined} />
              <div className="mx-5 mt-4">
                <div className="flex flex-wrap gap-3">
                  {images.map((im, i) => {
                    // 사진·장면을 따로 센다 (사진 1, 영상 장면 1 …)
                    const label = `${im.frame ? "영상 장면" : "사진"} ${images.slice(0, i + 1).filter((x) => !x.frame === !im.frame).length}`;
                    return (
                    <span key={im.previewUrl} className="relative size-16 shrink-0">
                      <img src={im.previewUrl} alt={label} className="size-16 rounded-control object-cover ring-1 ring-line" />
                      <button type="button" aria-label={`${label} 빼기`} onClick={() => { URL.revokeObjectURL(im.previewUrl); setImages((l) => l.filter((x) => x !== im)); }}
                        className="absolute -right-3 -top-3 grid size-11 place-items-center">
                        <span className="grid size-7 place-items-center rounded-full bg-ink/70 text-surface"><X size={16} strokeWidth={2.5} aria-hidden /></span>
                      </button>
                    </span>
                    );
                  })}
                  {photos < MAX_PHOTOS && images.length < MAX_IMAGES && (
                    <button type="button" aria-label="사진 추가" onClick={() => fileRef.current?.click()}
                      className="flex size-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-control bg-surface-2 text-ink-2 transition-colors active:bg-fill-pressed">
                      <Camera size={22} aria-hidden /><span className="text-micro tabular-nums">{photos}/{MAX_PHOTOS}</span>
                    </button>
                  )}
                  {images.length < MAX_IMAGES && (
                    <button type="button" aria-label={framing ? "동영상에서 장면 뽑는 중" : "동영상에서 장면 뽑기"} onClick={() => videoRef.current?.click()} disabled={framing} aria-busy={framing}
                      className="flex size-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-control bg-surface-2 text-ink-2 transition-colors active:bg-fill-pressed disabled:opacity-60">
                      <Film size={22} aria-hidden /><span className="text-micro">{framing ? "읽는 중" : "동영상"}</span>
                    </button>
                  )}
                </div>
                <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => addFiles(e.target.files)} data-testid="import-files" />
                <input ref={videoRef} type="file" accept="video/*" className="hidden" onChange={(e) => addVideo(e.target.files)} data-testid="import-video" />
                <p className="mt-2 text-caption text-ink-3" aria-live="polite">{framing
                  ? "영상에서 장면을 뽑고 있어요…"
                  : `요리책·손글씨는 사진만 올려도 돼요. 릴스·쇼츠는 화면 녹화를 '동영상'으로 올리면 장면을 최대 ${VIDEO_FRAMES}장 뽑아 화면 글자를 읽어요 (소리는 못 들어요)`}</p>
              </div>
              {srcOpen || url.trim() ? (
                <TextField wrapClass="mx-5 mt-5" label="원본 링크" aria-label="원본 링크" type="url" inputMode="url" placeholder="https://" value={url}
                  autoFocus={srcOpen && !url} onChange={(e) => { setUrl(e.target.value); setSrcOpen(true); }} />
              ) : (
                <Button variant="ghost" size="md" icon={<Plus size={20} aria-hidden />} className="ml-1 mt-3" onClick={() => setSrcOpen(true)}>원본 링크 추가</Button>
              )}
            </>
          )}

          {miss && (
            <div className="px-5 pt-8" data-testid="import-miss">
              <p className="text-headline text-ink">레시피를 찾지 못했어요</p>
              {miss.reason && <p className="mt-1 text-callout text-ink-2">{miss.reason}</p>}
              <div className="mt-5 flex flex-col gap-2">
                {miss.dishName && <Button ai size="md" block onClick={() => onMakeWithAi(miss.dishName!)}>‘{miss.dishName}’ AI로 만들기</Button>}
                {mode === "link" && (
                  <Button variant="secondary" size="md" block
                    onClick={() => toPaste({ title: TO_PASTE.title, body: "재료가 보이는 화면, 화면 녹화 영상, 댓글 속 레시피도 좋아요" })}>캡션·사진·영상으로 다시</Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </FullScreen>
  );
}
