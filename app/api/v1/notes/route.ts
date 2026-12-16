import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, withUser } from "@/lib/api";
import { isAdmin } from "@/lib/admin";
import { createNote, listNotes } from "@/lib/data";

export const runtime = "nodejs";

const schema = z.object({
  body: z.string().trim().min(1, "Write something first").max(5000),
  // The tab/page the user was on when they opened the notes overlay.
  page: z.string().max(200).regex(/^\//, "page must be a path").default("/"),
});

// Everyone sees their own notes; the admin sees everyone's.
export const GET = withUser(async (user) => {
  const admin = isAdmin(user.email);
  const notes = await listNotes(user.id, admin);
  return NextResponse.json({ notes, admin });
});

export const POST = withUser(async (user, req) => {
  const { body, page } = await parseBody(req, schema);
  // Name is taken from the account, never from the request, so it can't be spoofed.
  const note = await createNote({ user_id: user.id, author_name: user.name, page, body });
  return NextResponse.json({ note });
});
