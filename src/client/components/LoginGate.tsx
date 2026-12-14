import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { AuthResponse, PublicConfig } from "../../shared/types";
import { ApiError, api, errorMessage } from "../lib/api";
import { loadGoogleIdentity } from "../lib/google";

interface LoginGateProps {
  config: PublicConfig;
  onSignedIn: (auth: AuthResponse) => void;
}

/** Turns the API's terse auth errors into actionable copy for the sign-in form. */
function keyLoginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "That API key was rejected. Check the INGEST_API_KEY value (without trailing spaces or newlines) and try again.";
    }
    if (error.status === 500) {
      return "Sign-in is unavailable because the server is missing its auth secrets. Set INGEST_API_KEY and SESSION_SECRET, then redeploy.";
    }
  }
  return errorMessage(error);
}

export function LoginGate({ config, onSignedIn }: LoginGateProps) {
  const googleSlot = useRef<HTMLDivElement | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<"google" | "key" | "dev" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const clientId = config.googleClientId;
    if (!clientId) return;

    let cancelled = false;
    loadGoogleIdentity()
      .then((google) => {
        if (cancelled) return;
        google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => {
            if (!response.credential) {
              setError("Google sign-in did not return a credential.");
              return;
            }
            setBusy("google");
            setError(null);
            api
              .loginWithGoogle(response.credential)
              .then(onSignedIn)
              .catch((err: unknown) => setError(errorMessage(err)))
              .finally(() => setBusy(null));
          },
        });
        if (googleSlot.current) {
          google.accounts.id.renderButton(googleSlot.current, {
            theme: "outline",
            size: "large",
            text: "signin_with",
            shape: "rectangular",
          });
        }
      })
      .catch((err: unknown) => setError(errorMessage(err)));

    return () => {
      cancelled = true;
    };
  }, [config.googleClientId, onSignedIn]);

  async function handleKeyLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apiKey.trim()) {
      setError("Enter your ingest API key to continue.");
      return;
    }
    setBusy("key");
    setError(null);
    try {
      onSignedIn(await api.loginWithKey(apiKey.trim()));
    } catch (err) {
      setError(keyLoginErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleDevLogin() {
    setBusy("dev");
    setError(null);
    try {
      onSignedIn(await api.loginDev());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="login-screen">
      <div className="login-card panel">
        <div className="brand-row">
          <span className="brand-mark" aria-hidden="true">
            ▦
          </span>
          <div>
            <p className="brand-kicker">Trading bot</p>
            <h1 className="brand-name">{config.appName}</h1>
          </div>
        </div>

        <p className="login-subtitle">
          Sign in to stream, inspect, and export ML training metrics.
        </p>

        <form className="form-stack" onSubmit={handleKeyLogin}>
          <label className="field">
            <span className="field-label">Ingest API key</span>
            <span className="secret-input">
              <input
                type={showKey ? "text" : "password"}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="INGEST_API_KEY"
                autoComplete="current-password"
                spellCheck={false}
                autoFocus
              />
              <button
                type="button"
                className="secret-toggle"
                onClick={() => setShowKey((visible) => !visible)}
                onMouseDown={(event) => event.preventDefault()}
                aria-pressed={showKey}
                aria-label={showKey ? "Hide API key" : "Show API key"}
              >
                {showKey ? "Hide" : "Show"}
              </button>
            </span>
          </label>
          <button type="submit" className="btn btn-primary btn-block" disabled={busy !== null}>
            {busy === "key" ? "Signing in…" : "Sign in with API key"}
          </button>
        </form>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        {config.googleClientId ? (
          <>
            <div className="divider">
              <span>or sign in with Google</span>
            </div>
            <div ref={googleSlot} className="google-slot" />
          </>
        ) : (
          <div className="alert info">
            Google sign-in is not configured on this deployment. Use the ingest API key
            {config.devBypassEnabled ? " or the local dev bypass" : ""}.
          </div>
        )}

        {config.devBypassEnabled && (
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={() => void handleDevLogin()}
            disabled={busy !== null}
          >
            {busy === "dev" ? "Entering dev mode…" : "Continue in local dev mode"}
          </button>
        )}

        {busy === "google" && <p className="muted small">Verifying Google account…</p>}

        <p className="login-footnote">
          Sessions last 12 hours and are stored in this browser. Drive exports use the{" "}
          <code>drive.file</code> scope and upload directly from your browser.
        </p>
      </div>
    </div>
  );
}
