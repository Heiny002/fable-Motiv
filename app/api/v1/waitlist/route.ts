import { createHmac } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { countRecentWaitlistJoins, joinWaitlist } from "@/lib/data";

export const runtime = "nodejs";

const HOURLY_LIMIT = 10;

const schema = z
  .object({
    email: z.string().trim().toLowerCase().max(254).email("Enter a valid email address"),
    beta: z.boolean(),
    v1: z.boolean(),
    // Honeypot: hidden from people, so only bots fill it in.
    hp: z.string().max(500).optional(),
  })
  .refine((v) => v.beta || v.v1, { message: "Pick at least one release" });

/** Keyed hash so we can throttle per visitor without storing anyone's IP address. */
function hashIp(req: Request): string | null {
  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const key = process.env.AUTH_SECRET;
  if (!ip || !key) return null;
  return createHmac("sha256", key).update(`waitlist:${ip}`).digest("hex");
}

/** A plain form post, from a visitor who submitted before (or without) JavaScript. */
function isFormPost(req: Request): boolean {
  return (req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded");
}

async function readBody(req: Request): Promise<unknown> {
  if (!isFormPost(req)) return req.json().catch(() => ({}));
  const f = await req.formData();
  return { email: f.get("email") ?? "", beta: f.has("beta"), v1: f.has("v1"), hp: f.get("hp_extra") ?? "" };
}

// Public. The response is the same for new and existing emails, so it can't be
// used to find out who has signed up.
export async function POST(req: Request) {
  const res = await join(req);
  if (!isFormPost(req)) return res;
  // Relative on purpose, so it works on any host. 303 turns the POST into a GET.
  const result = res.ok ? "joined" : res.status === 400 ? "invalid" : "error";
  return new Response(null, { status: 303, headers: { Location: `/?waitlist=${result}` } });
}

async function join(req: Request): Promise<NextResponse> {
  try {
    const input = schema.parse(await readBody(req));
    if (input.hp) return NextResponse.json({ ok: true });

    const ipHash = hashIp(req);
    if (ipHash) {
      const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      if ((await countRecentWaitlistJoins(ipHash, since)) >= HOURLY_LIMIT) {
        return NextResponse.json(
          { error: "Too many signups from this connection. Try again in an hour." },
          { status: 429 }
        );
      }
    }
    await joinWaitlist({ email: input.email, beta: input.beta, v1: input.v1, ipHash });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.errors[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    console.error("waitlist error:", err);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
