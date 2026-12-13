import { useCallback, useEffect, useState } from "react";
import type { AuthResponse, PublicConfig } from "../shared/types";
import { api, errorMessage } from "./lib/api";
import { clearStoredSession, readStoredSession, writeStoredSession } from "./lib/auth";
import { Dashboard } from "./components/Dashboard";
import { LoginGate } from "./components/LoginGate";

export default function App() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [session, setSession] = useState<AuthResponse | null>(() => readStoredSession());

  const loadConfig = useCallback(async () => {
    setConfigError(null);
    try {
      setConfig(await api.getConfig());
    } catch (error) {
      setConfigError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSignedIn = useCallback((auth: AuthResponse) => {
    writeStoredSession(auth);
    setSession(auth);
  }, []);

  const handleSignOut = useCallback(() => {
    clearStoredSession();
    setSession(null);
  }, []);

  if (configError) {
    return (
      <div className="center-screen">
        <div className="panel narrow-panel">
          <h1 className="login-title">Dashboard unavailable</h1>
          <p className="login-subtitle">{configError}</p>
          <button type="button" className="btn btn-primary" onClick={() => void loadConfig()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="center-screen">
        <div className="spinner" aria-label="Loading" />
      </div>
    );
  }

  if (!session) {
    return <LoginGate config={config} onSignedIn={handleSignedIn} />;
  }

  return (
    <Dashboard
      config={config}
      session={session}
      onSignOut={handleSignOut}
      onSessionExpired={handleSignOut}
    />
  );
}
