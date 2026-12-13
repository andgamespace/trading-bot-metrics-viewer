import type { AuthResponse } from "../../shared/types";

const STORAGE_KEY = "tbmv.session.v1";

export function readStoredSession(): AuthResponse | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthResponse>;
    if (!parsed.token || !parsed.expires_at || !parsed.user) return null;
    if (parsed.expires_at <= Date.now()) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed as AuthResponse;
  } catch {
    return null;
  }
}

export function writeStoredSession(session: AuthResponse): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearStoredSession(): void {
  localStorage.removeItem(STORAGE_KEY);
}
