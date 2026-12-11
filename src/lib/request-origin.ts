/** Absolute origin for a direct-upload URL. Prefer the host the client used. */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? "";
  const host = forwarded || request.headers.get("host")?.trim() || "";
  if (!/^[A-Za-z0-9.-]+(?::\d+)?$/.test(host)) return url.origin;
  const protoHeader = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? "";
  const proto = protoHeader || url.protocol.replace(":", "");
  if (proto !== "http" && proto !== "https") return url.origin;
  return `${proto}://${host}`;
}
