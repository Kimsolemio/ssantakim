import { useCallback, useEffect, useRef, useState } from "react";

export const ttsSupported = typeof window !== "undefined" && "speechSynthesis" in window;

const squash = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "");
/** 지금 앱이 소리 내어 읽는 글 (마이크가 이 소리를 명령으로 듣지 않게) */
let reading = "";
/** 몇 번째 읽기인가: 같은 글을 다시 읽을 때, 앞서 끊긴 읽기가 "다 읽음"으로 지우지 않게 */
let turn = 0;

/** 현재 단계 읽어주기 (기기 내장 TTS, ko-KR) */
export function useSpeak() {
  const [enabled, setEnabled] = useState(false);
  const speak = useCallback((text: string) => {
    if (!ttsSupported) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ko-KR"; u.rate = 1;
    const ko = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith("ko"));
    if (ko) u.voice = ko;
    const own = ++turn;
    // 다 읽은 뒤에도 인식 결과는 조금 늦게 온다
    const over = () => { setTimeout(() => { if (turn === own) reading = ""; }, 1200); };
    reading = squash(text);
    u.onend = over; u.onerror = over;
    window.speechSynthesis.speak(u);
  }, []);
  const stop = useCallback(() => { if (ttsSupported) window.speechSynthesis.cancel(); }, []);
  useEffect(() => () => stop(), [stop]);
  return { enabled, setEnabled, speak, stop };
}

type RecognitionLike = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>>; resultIndex: number }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error?: string }) => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
function getRecognitionCtor(): (new () => RecognitionLike) | null {
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
export const voiceSupported = typeof window !== "undefined" && getRecognitionCtor() !== null;

export type VoiceCommand = "next" | "prev" | "timer" | "repeat";

/**
 * 들은 말 → 명령. 짧게 명령만 말했을 때만 받는다: 부엌의 대화("다음 주에 보자")나 앱이 읽는 소리에 단계가 넘어가지 않게.
 * spoken: 앱이 지금 읽고 있는 글 (그 안에 있는 말이면 앱 소리로 본다)
 */
export function voiceCommand(heard: string, spoken = ""): VoiceCommand | null {
  const t = squash(heard);
  if (!t || t.length > 9 || (spoken && spoken.includes(t))) return null;
  const s = t.replace(/^(?:자|음|어|이제|그럼|셰프|네|응|오케이|좋아|그(?=다음))+/, "").replace(/^\d+분(?=타이머)/, "");
  if (/^(?:다음(?!날|주|달|에|번에)|넥스트)/.test(s)) return "next";
  if (/^(?:이전(?!에)|뒤로|앞단계|전단계)/.test(s)) return "prev";
  if (/^(?:타이머|시작)/.test(s)) return "timer";
  if (/^(?:다시(?!마|다)|반복|한번더)/.test(s)) return "repeat";
  return null;
}
/** 다시 켜도 소용없는 오류 (계속 다시 켜면 마이크 표시가 깜빡이고 배터리만 쓴다) */
const VOICE_FATAL: Record<string, string> = {
  "not-allowed": "마이크 권한이 필요합니다", "service-not-allowed": "이 브라우저에서는 음성 명령을 쓸 수 없어요",
  "audio-capture": "마이크를 찾지 못했어요", network: "음성 명령은 인터넷이 연결돼야 해요", "language-not-supported": "이 기기는 한국어 음성 명령을 지원하지 않아요",
};

/** "다음", "이전", "타이머", "다시" 음성 명령 (크롬/안드로이드. iOS 사파리는 미지원이라 버튼 숨김) */
export function useVoiceCommands(onCommand: (c: VoiceCommand) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<RecognitionLike | null>(null);
  const cb = useRef(onCommand); cb.current = onCommand;
  const wantRef = useRef(false);

  const stop = useCallback(() => { wantRef.current = false; rec.current?.abort(); rec.current = null; setListening(false); }, []);
  const start = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = "ko-KR"; r.continuous = true; r.interimResults = false;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const c = voiceCommand(e.results[i][0]?.transcript ?? "", reading);
        if (c) cb.current(c);
      }
    };
    r.onerror = (e) => { const msg = e.error && VOICE_FATAL[e.error]; if (msg) { setError(msg); wantRef.current = false; setListening(false); } };
    r.onend = () => { if (wantRef.current) { try { r.start(); } catch { wantRef.current = false; setListening(false); } } else setListening(false); };
    rec.current = r; wantRef.current = true; setError(null);
    try { r.start(); setListening(true); } catch { setListening(false); }
  }, []);
  useEffect(() => () => { wantRef.current = false; rec.current?.abort(); }, []);
  return { listening, error, start, stop };
}
