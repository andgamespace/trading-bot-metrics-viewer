// Bindings are declared in wrangler.jsonc (DB) and as secrets in .dev.vars /
// `wrangler secret put` (everything else). This is a global interface, so it is
// picked up by the Worker TypeScript project without imports.
interface Env {
  DB: D1Database;
  INGEST_API_KEY?: string;
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  ALLOWED_EMAILS?: string;
  DEV_BYPASS?: string;
}
