import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, withUser } from "@/lib/api";
import { capMessage, takeUsage } from "@/lib/usage";
import { MAX_TTS_CHARS, speakableText, synthesize, ttsConfigured, ttsModel, voiceFor } from "@/lib/voice";

export const runtime = "nodejs";
export const maxDuration = 60;

const schema = z.object({ text: z.string().min(1).max(20000) });

// Coach reply → audio in the voice that matches the user's coach style. Any
// non-200 tells the client to fall back to the phone's built-in voice.
export const POST = withUser(async (user, req) => {
  if (!ttsConfigured()) {
    return NextResponse.json({ code: "tts_unavailable" }, { status: 503 });
  }
  const text = speakableText((await parseBody(req, schema)).text);
  if (!text) return NextResponse.json({ error: "Nothing to read." }, { status: 400 });
  if (text.length > MAX_TTS_CHARS) {
    // Too long to be worth the cost; the built-in voice reads it for free.
    return NextResponse.json({ code: "too_long" }, { status: 413 });
  }

  const usage = await takeUsage(user, "tts");
  if (!usage.ok) {
    return NextResponse.json({ error: capMessage(usage), code: "daily_cap" }, { status: 429 });
  }

  try {
    const voice = voiceFor(user.coach_style);
    const upstream = await synthesize(text, voice);
    // One line per playback, so "does it sound wrong?" can be checked against what was asked for.
    console.log(`[voice] tts ok model=${ttsModel()} voice=${voice} style=${user.coach_style} chars=${text.length}`);
    return new Response(upstream.body, {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[voice] synthesize failed:", err);
    return NextResponse.json({ code: "tts_failed" }, { status: 502 });
  }
});
