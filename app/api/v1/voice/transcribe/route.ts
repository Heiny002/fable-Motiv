import { NextResponse } from "next/server";
import { withUser } from "@/lib/api";
import { capMessage, takeUsage } from "@/lib/usage";
import { MAX_AUDIO_BYTES, sttConfigured, transcribe } from "@/lib/voice";

export const runtime = "nodejs";
export const maxDuration = 60;

// Mic → text. The client sends one recording; we return the transcript and the
// user reviews it in the message box before sending.
export const POST = withUser(async (user, req) => {
  if (!sttConfigured()) {
    return NextResponse.json({ error: "Voice input isn't set up yet.", code: "stt_unavailable" }, { status: 503 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get("audio");
  if (!(file instanceof Blob) || file.size === 0) {
    return NextResponse.json({ error: "No audio received." }, { status: 400 });
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "That recording is too long — try a shorter one." }, { status: 413 });
  }
  if (file.type && !file.type.startsWith("audio/") && !file.type.startsWith("video/")) {
    return NextResponse.json({ error: "Unsupported audio type." }, { status: 415 });
  }

  const usage = await takeUsage(user, "stt");
  if (!usage.ok) {
    return NextResponse.json({ error: capMessage(usage), code: "daily_cap" }, { status: 429 });
  }

  // Groq infers the format from the filename, so give it the right extension.
  const type = file.type || "audio/webm";
  const ext = type.includes("mp4") || type.includes("m4a") || type.includes("aac") ? "m4a"
    : type.includes("ogg") ? "ogg"
    : type.includes("wav") ? "wav"
    : type.includes("mpeg") ? "mp3"
    : "webm";

  try {
    const text = await transcribe(file, `speech.${ext}`);
    return NextResponse.json({ text });
  } catch (err) {
    console.error("[voice] transcribe failed:", err);
    return NextResponse.json({ error: "Couldn't transcribe that — try again." }, { status: 502 });
  }
});
