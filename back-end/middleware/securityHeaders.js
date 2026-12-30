// Keep executable assets and listing photos compatible with Vite and production.
// These baseline headers do not restrict the app's script, style or image sources.
export function securityHeaders(_request, response, next) {
  response.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  next();
}

// Apply before authentication, parsing and database availability checks so private
// JSON, validation failures and session errors all carry the same cache policy.
export function noStore(_request, response, next) {
  response.set("Cache-Control", "no-store");
  next();
}
