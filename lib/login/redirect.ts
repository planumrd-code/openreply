/**
 * Where to go after signing in. Only a path on this site is accepted, so a
 * crafted login link cannot send a signed-in user somewhere else.
 */
export function safeCallbackPath(value: string | null | undefined): string {
  const fallback = "/dashboard";
  if (!value) return fallback;
  try {
    const base = "http://internal.invalid";
    const url = new URL(value, base);
    if (url.origin !== base || !value.startsWith("/")) return fallback;
    const path = `${url.pathname}${url.search}${url.hash}`;
    return path.startsWith("//") ? fallback : path;
  } catch {
    return fallback;
  }
}
