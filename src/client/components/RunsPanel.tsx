import { useMemo, useState } from "react";
import type { MetricPoint, RunSummary } from "../../shared/types";
import { formatClock, formatStepRange, formatTimestamp } from "../lib/format";
import { RunDetail } from "./RunDetail";
import { StatusPill } from "./StatusPill";

export interface RunsPanelProps {
  runs: RunSummary[];
  runsLoading: boolean;
  runsError: string | null;
  refreshing: boolean;
  lastUpdated: number | null;
  onRefresh: () => void;
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  metric: string;
  onMetricChange: (metric: string) => void;
  split: string;
  onSplitChange: (split: string) => void;
  points: MetricPoint[];
  pointsLoading: boolean;
  metricsError: string | null;
  token: string;
  googleClientId: string | null;
  onExported: () => void;
  onSessionExpired: () => void;
}

export function RunsPanel({
  runs,
  runsLoading,
  runsError,
  refreshing,
  lastUpdated,
  onRefresh,
  selectedRunId,
  onSelectRun,
  metric,
  onMetricChange,
  split,
  onSplitChange,
  points,
  pointsLoading,
  metricsError,
  token,
  googleClientId,
  onExported,
  onSessionExpired,
}: RunsPanelProps) {
  const [query, setQuery] = useState("");

  const filteredRuns = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return runs;
    return runs.filter((run) =>
      [run.name ?? "", run.id, run.stage ?? "", run.model_type ?? "", run.status ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [runs, query]);

  const selectedRun = useMemo(
    () => runs.find((run) => run.id === selectedRunId) ?? null,
    [runs, selectedRunId],
  );

  return (
    <section className="runs-layout">
      <div className="panel runs-panel">
        <header className="panel-header">
          <div>
            <h2>Runs</h2>
            <p className="muted small">Auto-refreshes every 5s while a run is active.</p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={onRefresh}
            disabled={refreshing}
          >
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </header>

        <div className="runs-toolbar">
          <input
            className="input"
            type="search"
            placeholder="Filter by name, ID, or model"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Filter runs"
          />
        </div>

        {runsError && (
          <div className="alert error" role="alert">
            {runsError}
          </div>
        )}

        {runsLoading ? (
          <div className="empty-state">Loading runs…</div>
        ) : filteredRuns.length === 0 ? (
          <div className="empty-state">
            {runs.length === 0 ? (
              <>
                No runs yet. Push metrics with <code>POST /api/ingest</code> — see the Setup
                &amp; README tab for curl and Python examples.
              </>
            ) : (
              <>
                No runs match <strong>{query}</strong>.
              </>
            )}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table runs-table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Model</th>
                  <th>Status</th>
                  <th className="num">Points</th>
                  <th className="num">Steps</th>
                  <th className="num">Updated</th>
                </tr>
              </thead>
              <tbody>
                {filteredRuns.map((run) => (
                  <tr
                    key={run.id}
                    className={`run-row${run.id === selectedRunId ? " selected" : ""}`}
                    onClick={() => onSelectRun(run.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectRun(run.id);
                      }
                    }}
                    tabIndex={0}
                    aria-selected={run.id === selectedRunId}
                  >
                    <td>
                      <div className="run-name">{run.name ?? run.id}</div>
                      <div className="run-id mono">{run.id}</div>
                    </td>
                    <td>
                      <div>{run.model_type ?? "—"}</div>
                      {run.stage ? <div className="muted small">{run.stage}</div> : null}
                    </td>
                    <td>
                      <StatusPill status={run.status} />
                    </td>
                    <td className="num">{run.metric_count.toLocaleString()}</td>
                    <td className="num">{formatStepRange(run.metrics)}</td>
                    <td className="num muted">{formatTimestamp(run.last_timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="muted small panel-foot">
          {lastUpdated ? `Last refreshed ${formatClock(lastUpdated)}` : "Not refreshed yet"}
        </p>
      </div>

      <div className="panel detail-panel">
        {selectedRun ? (
          <RunDetail
            key={selectedRun.id}
            run={selectedRun}
            metric={metric}
            onMetricChange={onMetricChange}
            split={split}
            onSplitChange={onSplitChange}
            points={points}
            pointsLoading={pointsLoading}
            metricsError={metricsError}
            token={token}
            googleClientId={googleClientId}
            onExported={onExported}
            onSessionExpired={onSessionExpired}
          />
        ) : (
          <div className="empty-state">Select a run to inspect its metrics.</div>
        )}
      </div>
    </section>
  );
}
