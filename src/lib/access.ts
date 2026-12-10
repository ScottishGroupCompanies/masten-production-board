export function isUsersPath(pathname: string): boolean {
  return pathname === "/users" || pathname.startsWith("/users/");
}

export function isDiscontinuedPath(pathname: string): boolean {
  return pathname === "/discontinued" || pathname.startsWith("/discontinued/");
}

export function isAdminPath(pathname: string): boolean {
  return isUsersPath(pathname) || isDiscontinuedPath(pathname);
}

/**
 * Intake keeps its own bearer key. Webhook and cron routes are machine calls too.
 * Clerk must not run on these paths.
 */
export function isMachinePath(pathname: string): boolean {
  return (
    pathname === "/api/intake" ||
    pathname.startsWith("/api/intake/") ||
    pathname === "/api/webhooks" ||
    pathname.startsWith("/api/webhooks/") ||
    pathname === "/api/cron" ||
    pathname.startsWith("/api/cron/")
  );
}

/** Full access. Same capabilities the admin accounts had before Clerk. */
export function canOpenUsers(role: string): boolean {
  return role === "admin";
}

/** Marketing is view-only. Anything that used to be staff is not an edit role anymore. */
export function canEditBoard(role: string): boolean {
  return role === "admin";
}

export function roleLabel(role: string): string {
  return role === "marketing" ? "Marketing" : "Full access";
}
