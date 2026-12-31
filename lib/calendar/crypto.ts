import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

// Calendar credentials are encrypted before they reach the database, so a copy
// of the database alone can't open anyone's calendar. The key comes from
// AUTH_SECRET: rotating that means users reconnect their calendars.
function key(): Buffer {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return Buffer.from(hkdfSync("sha256", s, "motiv", "calendar-credentials-v1", 32));
}

/** `context` ties the ciphertext to its owner, so it can't be moved to another row. */
export function encryptSecret(plain: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

export function decryptSecret(enc: string, context: string): string {
  const raw = Buffer.from(enc, "base64");
  const d = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}
