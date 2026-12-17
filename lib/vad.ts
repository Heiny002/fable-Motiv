"use client";

// Hands-free listening: open the mic, wait for the user to start talking, and
// stop once they've been quiet for a moment. Detection is a simple volume (RMS)
// check against the room's own noise floor, measured in the first 300 ms.

const TICK_MS = 50;
const CALIBRATE_MS = 300;
const START_SPEECH_MS = 150; // this much loud audio counts as "started talking"
const MIN_SPEECH_MS = 300; // less than this in total is a cough/click — discard
const SILENCE_MS = 1300; // quiet this long after talking = done
const IDLE_MS = 30_000; // no speech at all: hand back null so the caller restarts
const MAX_MS = 60_000; // hard cap on one utterance

export function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  // iOS Safari records mp4/aac; Chrome and Android record webm/opus. Groq accepts both.
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"]) {
    if (MediaRecorder.isTypeSupported?.(t)) return t;
  }
  return undefined;
}

export function voiceModeSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined" &&
    !!(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext)
  );
}

/** Create the AudioContext inside a tap — iOS keeps it suspended otherwise. */
export function createAudioContext(): AudioContext {
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  ctx.resume().catch(() => {});
  return ctx;
}

/**
 * Record one utterance. Resolves with the audio once the user stops talking,
 * or null if they never spoke (idle timeout), only made a short noise, or the
 * signal was aborted. Rejects only if the mic can't be opened.
 *
 * The mic is released at the end of every utterance, so nothing records while
 * the coach is speaking (no echo), and iOS doesn't route playback through the
 * quiet call-style audio path it uses while the mic is open.
 */
export async function recordUtterance(
  ctx: AudioContext,
  signal: AbortSignal,
  onSpeechStart: () => void
): Promise<Blob | null> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  if (signal.aborted) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }

  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);

  const mime = pickMime();
  const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
  rec.start(250);

  return new Promise((resolve) => {
    let elapsed = 0;
    let floorSum = 0;
    let floorN = 0;
    let loudMs = 0;
    let started = false;
    let lastLoud = 0;
    let settled = false;

    const done = (keep: boolean) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      signal.removeEventListener("abort", onAbort);
      const finish = () => {
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        resolve(
          keep && loudMs >= MIN_SPEECH_MS
            ? new Blob(chunks, { type: rec.mimeType || mime || "audio/webm" })
            : null
        );
      };
      if (rec.state === "inactive") finish();
      else {
        rec.onstop = finish;
        rec.stop();
      }
    };
    const onAbort = () => done(false);
    signal.addEventListener("abort", onAbort);

    const timer = setInterval(() => {
      elapsed += TICK_MS;
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
      const rms = Math.sqrt(sum / samples.length);

      if (elapsed <= CALIBRATE_MS) {
        floorSum += rms;
        floorN += 1;
        return;
      }
      const threshold = Math.max(0.012, (floorSum / Math.max(1, floorN)) * 2.5);
      if (rms > threshold) {
        loudMs += TICK_MS;
        lastLoud = elapsed;
        if (!started && loudMs >= START_SPEECH_MS) {
          started = true;
          onSpeechStart();
        }
      }
      if (started && elapsed - lastLoud >= SILENCE_MS) done(true);
      else if (!started && elapsed >= IDLE_MS) done(false);
      else if (elapsed >= MAX_MS) done(started);
    }, TICK_MS);
  });
}
