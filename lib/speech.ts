"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const AUTO_KEY = "motiv_voice_autospeak";
const CACHE_LIMIT = 30;

/** A tiny silent WAV, built once. Playing it inside a tap "unlocks" audio on iOS. */
let silentUrl: string | null = null;
function silentWav(): string {
  if (silentUrl) return silentUrl;
  const samples = 800; // 0.1s at 8 kHz, 16-bit mono
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + samples * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples * 2, true);
  silentUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  return silentUrl;
}

/**
 * Reads coach replies aloud. Uses the server's ElevenLabs voice (matched to the
 * user's coach style) and falls back to the phone's built-in voice whenever that
 * isn't available — no key, over the daily voice cap, too long, or a network error.
 *
 * iOS only lets audio play from a user tap. Fetching the audio takes time, and
 * by then the tap is "over", so we keep ONE <audio> element and unlock it by
 * playing a silent clip synchronously inside the tap (Listen, or Send when
 * auto-speak is on). After that, iOS lets that same element play the real audio.
 */
export function useSpeech() {
  const [supported, setSupported] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const speakingIdRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const unlockedRef = useRef(false);
  const cacheRef = useRef(new Map<string, string>()); // message id -> audio object URL
  // Called once when the given message finishes playing (voice mode listens again then).
  const onEndRef = useRef<{ id: string; cb: () => void } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setSupported("speechSynthesis" in window || typeof Audio !== "undefined");
    try {
      setAutoSpeak(localStorage.getItem(AUTO_KEY) === "1");
    } catch {
      /* private mode */
    }
  }, []);

  const audio = useCallback((): HTMLAudioElement => {
    if (!audioRef.current) {
      const a = new Audio();
      a.preload = "auto";
      audioRef.current = a;
    }
    return audioRef.current;
  }, []);

  /** Call synchronously inside a tap so later playback is allowed on iOS. */
  const unlock = useCallback(() => {
    if (unlockedRef.current || typeof Audio === "undefined") return;
    const a = audio();
    a.src = silentWav();
    a.play()
      .then(() => {
        unlockedRef.current = true;
      })
      .catch(() => {});
  }, [audio]);

  const finish = useCallback((id: string) => {
    if (speakingIdRef.current === id) {
      speakingIdRef.current = null;
      setSpeakingId(null);
    }
    const end = onEndRef.current;
    if (end && end.id === id) {
      onEndRef.current = null;
      end.cb();
    }
  }, []);

  const cancel = useCallback(() => {
    if (typeof window === "undefined") return;
    audioRef.current?.pause();
    window.speechSynthesis?.cancel();
    onEndRef.current = null; // a cancel is not a "finished" — callers handle their own stop
    speakingIdRef.current = null;
    setSpeakingId(null);
  }, []);

  const deviceSpeak = useCallback(
    (text: string, id: string) => {
      if (!("speechSynthesis" in window)) return finish(id);
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.02;
      u.onend = () => finish(id);
      u.onerror = () => finish(id);
      window.speechSynthesis.speak(u);
    },
    [finish]
  );

  const speak = useCallback(
    (text: string, id: string, opts: { onEnd?: () => void } = {}) => {
      if (typeof window === "undefined") return;
      const clean = text.trim();
      if (!clean) {
        opts.onEnd?.();
        return;
      }
      // Tapping the message that's playing stops it.
      if (speakingIdRef.current === id) return cancel();
      cancel();
      if (opts.onEnd) onEndRef.current = { id, cb: opts.onEnd };
      speakingIdRef.current = id;
      setSpeakingId(id);
      unlock(); // no-op once unlocked; must happen before any await

      (async () => {
        let url = cacheRef.current.get(id);
        if (!url) {
          try {
            const res = await fetch("/api/v1/voice/speak", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text: clean }),
            });
            if (res.ok) {
              url = URL.createObjectURL(await res.blob());
              cacheRef.current.set(id, url);
              if (cacheRef.current.size > CACHE_LIMIT) {
                const oldest = cacheRef.current.keys().next().value as string;
                URL.revokeObjectURL(cacheRef.current.get(oldest)!);
                cacheRef.current.delete(oldest);
              }
            }
          } catch {
            /* fall through to the device voice */
          }
        }
        if (speakingIdRef.current !== id) return; // cancelled while fetching

        if (url) {
          const a = audio();
          a.src = url;
          a.onended = () => finish(id);
          a.onerror = () => finish(id);
          try {
            await a.play();
            return;
          } catch {
            /* autoplay refused — use the device voice instead */
          }
        }
        if (speakingIdRef.current === id) deviceSpeak(clean, id);
      })();
    },
    [audio, cancel, deviceSpeak, finish, unlock]
  );

  const toggleAutoSpeak = useCallback(() => {
    unlock(); // the toggle is a tap — a good moment to unlock audio
    setAutoSpeak((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTO_KEY, next ? "1" : "0");
      } catch {
        /* private mode */
      }
      if (!next) cancel();
      return next;
    });
  }, [cancel, unlock]);

  // Stop speaking and release cached audio when the chat unmounts.
  useEffect(() => {
    const cache = cacheRef.current;
    return () => {
      cancel();
      cache.forEach((u) => URL.revokeObjectURL(u));
      cache.clear();
    };
  }, [cancel]);

  return { supported, speak, cancel, unlock, speakingId, autoSpeak, toggleAutoSpeak };
}
