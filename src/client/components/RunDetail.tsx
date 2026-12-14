import { useState } from "react";
import type { MetricPoint, RunSummary } from "../../shared/types";
import { ApiError, errorMessage } from "../lib/api";
import { exportRunToDrive } from "../lib/exporter";
import type { DriveFile } from "../lib/google";
import {
  formatDuration,
  formatNumber,
  formatStepRange,
  formatTimestamp,
  formatUsd,
} from "../lib/format";
import { Sparkline } from "./Sparkline";
import { StatusPill } from "./StatusPill";

interface RunDetailProps {
  run: RunSummary;
  metric: string;
  onMetricChange: (value: string) => void;
  split: string;
  onSplitChange: (value: string) => void;
  points: MetricPoint[];
  pointsLoading: boolean;
  metricsError: string | null;
  token: string;
  googleClientId: string | null;
  onExported: () => void;
  onSessionExpired: () => void;
}

interface ExportState {
  status: "idle" | "busy" | "done" | "error";
  message?: string;
  files?: DriveFile[];
}

export function RunDetail({
  run,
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
}: RunDetailProps) {
  const [exportState, setExportState] = useState<ExportState>({ status: "idle" });
  const latestPoints = [...points].reverse().slice(0, 20);

  async function handleExport() {
    if (!googleClientId || exportState.status === "busy") return;
    const label = run.name ?? run.id;
    const confirmed = window.confirm(
      `Export "${label}" to Google Drive and delete it from D1?\n\n` +
        "This uploads JSON and CSV copies of every point, then permanently removes the run from the database.",
    );
    if (!confirmed) return;

    setExportState({ status: "busy", message: "Starting…" });
    try {
      const result = await exportRunToDrive({
        token,
        run,
        googleClientId,
        onProgress: (message) => setExportState({ status: "busy", message }),
      });
      setExportState({
        status: "done",
        message: `Uploaded ${result.pointCount.toLocaleString()} points and pruned ${result.deletedMetrics.toLocaleString()} D1 rows.`,
        files: result.files,
      });
      onExported();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onSessionExpired();
        return;
      }
      setExportState({ status: "error", message: errorMessage(error) });
    }
  }

  return (
    <div className="run-detail">
      <header className="detail-header">
        <div>
          <div className="detail-title-row">
            <h2>{run.name ?? run.id}</h2>
            <StatusPill status={run.status} />
          </div>
          <p className="mono small muted">{run.id}</p>
        </div>
      </header>

      <dl className="detail-meta">
        <div>
          <dt>Model</dt>
          <dd>{run.model_type ?? "—"}</dd>
        </div>
        {run.stage && (
          <div>
            <dt>Stage</dt>
            <dd>{run.stage}</dd>
          </div>
        )}
        {run.remaining_balance_usd !== null && (
          <div>
            <dt>Balance</dt>
            <dd>{formatUsd(run.remaining_balance_usd)}</dd>
          </div>
        )}
        <div>
          <dt>Points</dt>
          <dd>{run.metric_count.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Steps</dt>
          <dd>{formatStepRange(run.metrics)}</dd>
        </div>
        <div>
          <dt>Started</dt>
          <dd>{formatTimestamp(run.started_at)}</dd>
        </div>
        <div>
          <dt>Ended</dt>
          <dd>{formatTimestamp(run.ended_at)}</dd>
        </div>
        <div>
          <dt>Duration</dt>
          <dd>{formatDuration(run.started_at, run.ended_at)}</dd>
        </div>
      </dl>

      {run.metrics.length === 0 ? (
        <div className="empty-state">No metrics recorded for this run yet.</div>
      ) : (
        <>
          <div className="filter-row">
            <label className="field compact">
              <span className="field-label">Metric</span>
              <select value={metric} onChange={(event) => onMetricChange(event.target.value)}>
                {run.metrics.map((summary) => (
                  <option key={summary.name} value={summary.name}>
                    {summary.name} · {summary.point_count.toLocaleString()} pts
                  </option>
                ))}
              </select>
            </label>
            <label className="field compact">
              <span className="field-label">Split</span>
              <select value={split} onChange={(event) => onSplitChange(event.target.value)}>
                <option value="">All splits</option>
                <option value="train">train</option>
                <option value="val">val</option>
                <option value="test">test</option>
                <option value="eval">eval</option>
                <option value="paper">paper</option>
              </select>
            </label>
            <span className="muted small filter-note">
              Latest value{" "}
              <strong>
                {formatNumber(points.length > 0 ? points[points.length - 1].metric_value : null)}
              </strong>
            </span>
          </div>

          {metricsError && (
            <div className="alert error" role="alert">
              {metricsError}
            </div>
          )}

          {pointsLoading && points.length === 0 ? (
            <div className="sparkline-empty">Loading metrics…</div>
          ) : (
            <Sparkline points={points} metricName={metric} />
          )}

          <div className="table-wrap">
            <table className="table points-table">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Epoch</th>
                  <th>Split</th>
                  <th>Value</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {latestPoints.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted">
                      No points match these filters.
                    </td>
                  </tr>
                ) : (
                  latestPoints.map((point, index) => (
                    <tr key={`${point.timestamp}-${point.step}-${index}`}>
                      <td className="num">{point.step.toLocaleString()}</td>
                      <td className="num">{point.epoch ?? "—"}</td>
                      <td>{point.split ?? "—"}</td>
                      <td className="num">{formatNumber(point.metric_value)}</td>
                      <td className="num muted">{formatTimestamp(point.timestamp)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <section className="export-box">
        <div>
          <h3>Export to Google Drive &amp; prune DB</h3>
          <p className="muted small">
            Uploads the full run as JSON and CSV straight from this browser, then deletes its
            rows from D1. Only run this after the training job has finished.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void handleExport()}
          disabled={!googleClientId || exportState.status === "busy"}
          title={googleClientId ? undefined : "Set GOOGLE_CLIENT_ID to enable Google Drive export."}
        >
          {exportState.status === "busy" ? "Exporting…" : "Export to Drive & prune DB"}
        </button>
        {exportState.message && (
          <p
            className={`small ${exportState.status === "error" ? "text-danger" : "muted"}`}
            role={exportState.status === "error" ? "alert" : undefined}
          >
            {exportState.message}
          </p>
        )}
        {exportState.files && (
          <ul className="drive-links">
            {exportState.files.map((file) => (
              <li key={file.id}>
                <a
                  href={file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {file.name} ↗
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
