/** Apple's app-specific passwords are 16 letters, shown as abcd-efgh-ijkl-mnop. Null if it isn't one. */
export function normalizeAppPassword(input: string): string | null {
  const s = input.trim().toLowerCase();
  if (!/^[a-z]{4}([-\s]?[a-z]{4}){3}$/.test(s)) return null;
  return (s.replace(/[-\s]/g, "").match(/.{4}/g) ?? []).join("-");
}
