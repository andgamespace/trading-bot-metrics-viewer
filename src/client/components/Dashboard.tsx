import { useCallback, useEffect, useMemo, useState } from "react";
import type { AuthResponse, MetricPoint, PublicConfig, RunSummary } from "../../shared/types";
import { ApiError, api, errorMessage } from "../lib/api";
import { formatClock, formatNumber } from "../lib/format";
import { ReadmeTab } from "./ReadmeTab";
import { RunsPanel } from "./RunsPanel";

interface DashboardProps {
  config: PublicConfig;
  session: AuthResponse;
  onSignOut: () => void;
  onSessionExpired: () => void;
}

type Tab = "live" | "setup";

export function Dashboard({ config, session, onSignOut, onSessionExpired }: DashboardProps) {
  const token = session.token;
  const [tab, setTab] = useState<Tab>("live");
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [runsLoading, setRunsLoading] = useState(true);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [metric, setMetric] = useState("");
  const [split, setSplit] = useState("");
  const [points, setPoints] = useState<MetricPoint[]>([]);
  const [pointsLoading, setPointsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const refreshRuns = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const response = await api.listRuns(token);
        setRuns(response.runs);
        setRunsError(null);
        setLastUpdated(Date.now());
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          onSessionExpired();
          return;
        }
        setRunsError(errorMessage(error));
      } finally {
        if (!silent) {
          setRefreshing(false);
          setRunsLoading(false);
        }
      }
    },
    [token, onSessionExpired],
  );

  useEffect(() => {
    void refreshRuns(false);
  }, [refreshRuns]);

  const selectedRun = useMemo(
    () => runs.find((run) => run.id === selectedRunId) ?? null,
    [runs, selectedRunId],
  );
  const active = selectedRun?.status === "running";
  const hasActiveRun = runs.some((run) => run.status === "running");

  useEffect(() => {
    if (runs.length === 0) {
      setSelectedRunId(null);
      return;
    }
    setSelectedRunId((current) =>
      current && runs.some((run) => run.id === current) ? current : runs[0].id,
    );
  }, [runs]);

  useEffect(() => {
    const names = selectedRun?.metrics.map((summary) => summary.name) ?? [];
    setMetric((current) => (current && names.includes(current) ? current : names[0] ?? ""));
  }, [selectedRun]);

  useEffect(() => {
    if (!hasActiveRun || tab !== "live") return;
    const timer = window.setInterval(() => {
      void refreshRuns(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasActiveRun, tab, refreshRuns]);

  useEffect(() => {
    if (!selectedRunId || !metric) {
      setPoints([]);
      return;
    }

    let cancelled = false;
    setPointsLoading(true);

    const load = async () => {
      try {
        const response = await api.getMetrics(token, selectedRunId, {
          metric,
          split: split || undefined,
          limit: 200,
        });
        if (cancelled) return;
        setPoints(response.points);
        setMetricsError(null);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 401) {
          onSessionExpired();
          return;
        }
        setMetricsError(errorMessage(error));
      } finally {
        if (!cancelled) setPointsLoading(false);
      }
    };

    void load();
    const timer = active
      ? window.setInterval(() => {
          void load();
        }, 5000)
      : undefined;

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [selectedRunId, metric, split, token, active, onSessionExpired]);

  const handleExported = useCallback(() => {
    setPoints([]);
    void refreshRuns(true);
  }, [refreshRuns]);

  const totalPoints = useMemo(
    () => runs.reduce((sum, run) => sum + run.metric_count, 0),
    [runs],
  );
  const activeRuns = runs.filter((run) => run.status === "running").length;
  const identity = session.user.email ?? session.user.name ?? session.user.method;
  const initials = identity.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "ME";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-row compact">
            <span className="brand-mark" aria-hidden="true">
              ▦
            </span>
            <div>
              <h1 className="brand-name small">{config.appName}</h1>
              <p className="brand-kicker">Cloudflare Worker · D1</p>
            </div>
          </div>
          <div className="topbar-right">
            <span className="user-chip" title={identity}>
              <span className="avatar" aria-hidden="true">
                {initials}
              </span>
              <span className="user-name">{identity}</span>
            </span>
            <button type="button" className="btn btn-ghost btn-small" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="content">
        <div className="stat-row">
          <div className="stat-card">
            <span className="stat-label">Runs tracked</span>
            <strong>{runs.length.toLocaleString()}</strong>
          </div>
          <div className="stat-card">
            <span className="stat-label">Active</span>
            <strong>{activeRuns.toLocaleString()}</strong>
          </div>
          <div className="stat-card">
            <span className="stat-label">Metric points</span>
            <strong>{formatNumber(totalPoints)}</strong>
          </div>
          <div className="stat-card">
            <span className="stat-label">Latest sync</span>
            <strong>{lastUpdated ? formatClock(lastUpdated) : "—"}</strong>
          </div>
        </div>

        <div className="tabs" role="tablist" aria-label="Dashboard sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "live"}
            className={`tab${tab === "live" ? " active" : ""}`}
            onClick={() => setTab("live")}
          >
            Live runs &amp; metrics
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "setup"}
            className={`tab${tab === "setup" ? " active" : ""}`}
            onClick={() => setTab("setup")}
          >
            Setup &amp; README
          </button>
        </div>

        {tab === "live" ? (
          <RunsPanel
            runs={runs}
            runsLoading={runsLoading}
            runsError={runsError}
            refreshing={refreshing}
            lastUpdated={lastUpdated}
            onRefresh={() => void refreshRuns(false)}
            selectedRunId={selectedRunId}
            onSelectRun={setSelectedRunId}
            metric={metric}
            onMetricChange={setMetric}
            split={split}
            onSplitChange={setSplit}
            points={points}
            pointsLoading={pointsLoading}
            metricsError={metricsError}
            token={token}
            googleClientId={config.googleClientId}
            onExported={handleExported}
            onSessionExpired={onSessionExpired}
          />
        ) : (
          <section className="panel readme-panel">
            <ReadmeTab />
          </section>
        )}
      </main>
    </div>
  );
}

