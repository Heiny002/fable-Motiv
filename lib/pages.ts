/** Human-readable name for an app path, used to tag where a note was written. */
export function pageLabel(path: string): string {
  if (path.startsWith("/chat")) return "Coach";
  if (path.startsWith("/today") || path.startsWith("/checkin")) return "Check-in";
  if (path.startsWith("/dashboard")) return "Goals";
  if (path.startsWith("/goals/")) return "Goal detail";
  if (path.startsWith("/memory")) return "Memory";
  if (path.startsWith("/calendar")) return "Calendar";
  if (path.startsWith("/admin/users")) return "Users";
  if (path.startsWith("/settings")) return "Settings";
  return path;
}
