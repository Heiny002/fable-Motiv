import type { CoachStyle } from "./types";

// Groq speech-to-text (OpenAI-compatible). Verified against Groq's docs:
// whisper-large-v3-turbo is the fast/cheap model; 25 MB upload limit on the free
// tier; flac/mp3/mp4/mpeg/mpga/m4a/ogg/wav/webm accepted.
const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_MODEL = "whisper-large-v3-turbo";
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // we stop well under Groq's 25 MB

// ElevenLabs text-to-speech. Verified against ElevenLabs' docs:
// POST /v1/text-to-speech/{voice_id}, xi-api-key header. eleven_flash_v2_5 is
// the low-latency model at half the per-character price.
const EL_BASE = "https://api.elevenlabs.io/v1/text-to-speech";
const EL_MODEL = "eleven_flash_v2_5";
const EL_FORMAT = "mp3_44100_64"; // small files; available on every tier
// We bill by character, so cap what one tap can cost. Coach replies are far shorter.
export const MAX_TTS_CHARS = 3000;

/** The voice ElevenLabs uses in its own API examples — a safe default for any account. */
const DEFAULT_VOICE = "JBFqnCBsd6RMkjVDRZzb";

/** Built-in voice choices per coach style (chosen by the owner); env vars override these. */
const STYLE_VOICES: Partial<Record<CoachStyle, string>> = {
  drill_sergeant: "Csl0vkcBfWnfYT30wkjW",
};

/**
 * Voice per coach style. Each can be overridden with an env var holding a
 * voice_id from the ElevenLabs Voice Library (voice IDs aren't secrets).
 */
export function voiceFor(style: CoachStyle): string {
  const byStyle: Record<CoachStyle, string | undefined> = {
    gentle: process.env.ELEVENLABS_VOICE_GENTLE,
    supportive: process.env.ELEVENLABS_VOICE_SUPPORTIVE,
    challenging: process.env.ELEVENLABS_VOICE_CHALLENGING,
    drill_sergeant: process.env.ELEVENLABS_VOICE_DRILL_SERGEANT,
  };
  return (
    byStyle[style]?.trim() ||
    STYLE_VOICES[style] ||
    process.env.ELEVENLABS_VOICE_ID?.trim() ||
    DEFAULT_VOICE
  );
}

export function sttConfigured(): boolean {
  return !!process.env.GROQ_API_KEY;
}
export function ttsConfigured(): boolean {
  return !!process.env.ELEVENLABS_API_KEY;
}

/** Strip markdown the coach might use so it isn't read aloud as symbols. */
export function speakableText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_#>~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function transcribe(audio: Blob, filename: string): Promise<string> {
  const form = new FormData();
  form.append("file", audio, filename);
  form.append("model", GROQ_MODEL);
  form.append("language", "en");
  form.append("response_format", "json");
  const res = await fetch(GROQ_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: form,
  });
  if (!res.ok) {
    throw new Error(`groq ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as { text?: string };
  return (data.text ?? "").trim();
}

/** Returns the upstream response so the caller can stream the audio straight through. */
export async function synthesize(text: string, voiceId: string): Promise<Response> {
  const res = await fetch(`${EL_BASE}/${encodeURIComponent(voiceId)}?output_format=${EL_FORMAT}`, {
    method: "POST",
    headers: {
      "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "",
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({ text, model_id: EL_MODEL }),
  });
  if (!res.ok) {
    throw new Error(`elevenlabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return res;
}
