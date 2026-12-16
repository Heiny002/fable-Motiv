import { NextResponse } from "next/server";
import { withUser } from "@/lib/api";
import { isAdmin } from "@/lib/admin";
import { deleteNote } from "@/lib/data";

export const runtime = "nodejs";

export const DELETE = withUser(async (user, _req, params) => {
  const removed = await deleteNote(user.id, params.id, isAdmin(user.email));
  if (!removed) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
});
