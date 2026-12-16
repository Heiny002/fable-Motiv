import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, withUser } from "@/lib/api";
import { isAdmin } from "@/lib/admin";
import { countOtherRecentNotes, createNote, listNotes, listUsers } from "@/lib/data";
import { pageLabel } from "@/lib/pages";
import { sendPushToUser } from "@/lib/push";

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

  // Tell the admin(s) — but not about their own notes, and only once per burst:
  // a user firing off several notes in a few minutes gets one push, not five.
  if (!isAdmin(user.email)) {
    try {
      const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      if ((await countOtherRecentNotes(user.id, note.id, since)) === 0) {
        const admins = (await listUsers()).filter((u) => isAdmin(u.email));
        const preview = body.length > 100 ? `${body.slice(0, 97)}…` : body;
        await Promise.all(
          admins.map((a) =>
            sendPushToUser(a.id, {
              title: `📝 New note from ${user.name} (${pageLabel(page)})`,
              body: preview,
              url: "/chat?notes=1", // opens the app with the Notes overlay up
            }).catch(() => 0)
          )
        );
      }
    } catch (err) {
      // The note is saved; a failed notification shouldn't fail the request.
      console.error("[notes] admin push failed:", err);
    }
  }

  return NextResponse.json({ note });
});
