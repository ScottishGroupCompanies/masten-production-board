export type BoardRole = "admin" | "marketing";

/** Dynamic env reads stay live on Cloudflare Workers. Next only inlines `process.env.NAME`. */
function readEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function parseEmailList(value: string | undefined): string[] {
  if (!value) return [];
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const part of value.split(",")) {
    const email = part.trim().toLowerCase();
    if (!email.includes("@") || /\s/.test(email) || seen.has(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  return emails;
}

export function serverAllowlist(env: { full?: string; view?: string } = {}): { full: string[]; view: string[] } {
  const full = parseEmailList(env.full ?? readEnv("BOARD_FULL_ACCESS_EMAILS"));
  const fullSet = new Set(full);
  const view = parseEmailList(env.view ?? readEnv("BOARD_VIEW_ONLY_EMAILS")).filter((email) => !fullSet.has(email));
  return { full, view };
}

/** Full access wins when an address is on both lists. Any verified address may match. */
export function roleForVerifiedEmails(
  emails: string[],
  full: readonly string[],
  view: readonly string[],
): { email: string; role: BoardRole } | null {
  const fullSet = new Set(full.map((email) => email.trim().toLowerCase()));
  const viewSet = new Set(view.map((email) => email.trim().toLowerCase()));
  const normalized = emails.map((email) => email.trim().toLowerCase());
  for (const email of normalized) {
    if (fullSet.has(email)) return { email, role: "admin" };
  }
  for (const email of normalized) {
    if (viewSet.has(email)) return { email, role: "marketing" };
  }
  return null;
}

export function serverRoleForEmail(email: string): BoardRole | null {
  const normalized = email.trim().toLowerCase();
  const { full, view } = serverAllowlist();
  return roleForVerifiedEmails([normalized], full, view)?.role ?? null;
}

export function displayNameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? "Shop";
  const words = local
    .replace(/[._+-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1));
  const name = words.join(" ");
  return name.slice(0, 80) || "Shop";
}
