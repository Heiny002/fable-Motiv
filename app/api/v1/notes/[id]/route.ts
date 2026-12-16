import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, withUser } from "@/lib/api";
import { isAdmin } from "@/lib/admin";
import { deleteNote, setNoteDone } from "@/lib/data";

export const runtime = "nodejs";

export const DELETE = withUser(async (user, _req, params) => {
  const removed = await deleteNote(user.id, params.id, isAdmin(user.email));
  if (!removed) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
});

const patchSchema = z.object({ done: z.boolean() });

// Toggle done. Same permission as delete: the note's owner, or the admin.
export const PATCH = withUser(async (user, req, params) => {
  const { done } = await parseBody(req, patchSchema);
  const note = await setNoteDone(user.id, params.id, done, isAdmin(user.email));
  if (!note) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ note });
});
