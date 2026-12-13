import { HttpError } from "./http";
import type { AuthMethod, AuthResponse, SessionUser } from "../shared/types";

const SESSION_TTL_SECONDS = 12 * 60 * 60;
const MIN_SECRET_LENGTH = 8;
const encoder = new TextEncoder();

interface SessionClaims {
  sub: string;
  email?: string;
  name?: string;
  method: AuthMethod;
  iat: number;
  exp: number;
}

interface GoogleTokenInfo {
  aud?: string;
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  exp?: string | number;
}

export function timingSafeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left[index] ^ right[index];
  }
  return diff === 0;
}

export function requireIngestKey(request: Request, env: Env): void {
  if (!env.INGEST_API_KEY) {
    throw new HttpError(503, "Ingest is not configured (INGEST_API_KEY is missing)");
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token || !timingSafeEqual(token, env.INGEST_API_KEY)) {
    throw new HttpError(401, "Invalid ingest API key");
  }
}

export async function signSession(env: Env, user: SessionUser): Promise<AuthResponse> {
  const secret = resolveSessionSecret(env);
  if (!secret) {
    throw new HttpError(503, "Sessions are not configured (set SESSION_SECRET)");
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const claims: SessionClaims = {
    sub: user.sub,
    method: user.method,
    iat: issuedAt,
    exp: issuedAt + SESSION_TTL_SECONDS,
  };
  if (user.email) claims.email = user.email;
  if (user.name) claims.name = user.name;

  const header = { alg: "HS256", typ: "JWT" };
  const signingInput = `${base64UrlEncode(encoder.encode(JSON.stringify(header)))}.${base64UrlEncode(
    encoder.encode(JSON.stringify(claims)),
  )}`;
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput));

  return {
    token: `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`,
    expires_at: claims.exp * 1000,
    user,
  };
}

export async function verifySession(request: Request, env: Env): Promise<SessionUser | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;

  const secret = resolveSessionSecret(env);
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;

  try {
    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(signaturePart),
      encoder.encode(`${headerPart}.${payloadPart}`),
    );
    if (!valid) return null;

    const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadPart))) as SessionClaims;
    if (!claims || typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) return null;
    if (!claims.sub || !claims.method) return null;

    const user: SessionUser = { sub: claims.sub, method: claims.method };
    if (claims.email) user.email = claims.email;
    if (claims.name) user.name = claims.name;
    return user;
  } catch {
    return null;
  }
}

export async function requireSession(request: Request, env: Env): Promise<SessionUser> {
  const user = await verifySession(request, env);
  if (!user) throw new HttpError(401, "Authentication required");
  return user;
}

export async function verifyGoogleCredential(env: Env, credential: string): Promise<SessionUser> {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) throw new HttpError(400, "Google sign-in is not configured on this server");

  const response = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
  );
  if (!response.ok) {
    throw new HttpError(401, "Google ID token could not be verified");
  }

  const info = (await response.json()) as GoogleTokenInfo;
  if (info.aud !== clientId) {
    throw new HttpError(401, "Google ID token audience mismatch");
  }
  const expiresAt = Number(info.exp ?? 0);
  if (!Number.isFinite(expiresAt) || expiresAt * 1000 <= Date.now()) {
    throw new HttpError(401, "Google ID token has expired");
  }
  const emailVerified = info.email_verified === true || info.email_verified === "true";
  if (!emailVerified || !info.email) {
    throw new HttpError(401, "Google account email is not verified");
  }

  const allowedEmails = (env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const email = info.email.toLowerCase();
  if (allowedEmails.length > 0 && !allowedEmails.includes(email)) {
    throw new HttpError(403, "This Google account is not allowed to access the dashboard");
  }

  const user: SessionUser = {
    sub: `google:${info.sub ?? email}`,
    email,
    method: "google",
  };
  if (info.name) user.name = info.name;
  return user;
}

function resolveSessionSecret(env: Env): string | null {
  const secret = env.SESSION_SECRET?.trim() || env.INGEST_API_KEY?.trim() || "";
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value: string): Uint8Array {
  const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
