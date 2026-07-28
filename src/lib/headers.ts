export const CACHE_NO_STORE = "no-store, must-revalidate";
export const CACHE_PUBLIC_PAGE = "public, max-age=0, s-maxage=2592000";

const DEFAULT_SECURITY_HEADERS: Record<string, string> = {
  "Permissions-Policy": "geolocation=(), microphone=(), camera=(), payment=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
};

export function setSecurityHeaders(headers: Headers) {
  for (const [key, value] of Object.entries(DEFAULT_SECURITY_HEADERS)) {
    headers.set(key, value);
  }
}
