// Types shared by the Worker API and the React client.
// Keep this file free of DOM and Workers-runtime globals.

export type MetricSplit = "train" | "val" | "test" | "eval" | "paper";

/** Canonical run lifecycle states accepted by `POST /api/ingest`. */
export type RunStatus = "running" | "completed" | "failed" | "pruned" | "rejected";

/**
 * One metric sample. `value`/`ts` are the canonical field names emitted by the
 * Python tracking hook (`ml_train/tracking.py`); `metric_value`/`timestamp` are
 * the legacy names and stay supported.
 */
export interface IngestPoint {
  step: number;
  epoch?: number | null;
  split?: MetricSplit | null;
  metric_name: string;
  value?: number;
  ts?: number;
  metric_value?: number;
  timestamp?: number;
}

export interface RunMeta {
  name?: string;
  stage?: string;
  model_type?: string;
  status?: RunStatus | string;
  remaining_balance_usd?: number | string;
  started_at?: number;
  ended_at?: number;
  config_json?: string | Record<string, unknown>;
}

export interface IngestPayload {
  run_id: string;
  run_meta?: RunMeta;
  points: IngestPoint[];
  /** Legacy duplicate of `run_meta.remaining_balance_usd`; either is accepted. */
  remaining_balance_usd?: number;
}

export interface IngestResponse {
  ok: true;
  run_id: string;
  inserted: number;
}

export interface MetricPoint {
  step: number;
  epoch: number | null;
  split: string | null;
  metric_name: string;
  metric_value: number;
  timestamp: number;
}

export interface MetricSummary {
  name: string;
  point_count: number;
  min_step: number;
  max_step: number;
  latest_value: number | null;
  latest_step: number | null;
  latest_timestamp: number | null;
}

export interface RunSummary {
  id: string;
  name: string | null;
  stage: string | null;
  model_type: string | null;
  status: string | null;
  started_at: number | null;
  ended_at: number | null;
  remaining_balance_usd: number | null;
  metric_count: number;
  last_timestamp: number | null;
  metrics: MetricSummary[];
}

export interface RunsResponse {
  runs: RunSummary[];
}

export interface MetricsResponse {
  run_id: string;
  points: MetricPoint[];
  next_before_step: number | null;
  next_before_id: number | null;
}

export interface DeleteRunResponse {
  ok: true;
  run_id: string;
  deleted_metrics: number;
  deleted_runs: number;
}

export type AuthMethod = "google" | "api-key" | "dev";

export interface SessionUser {
  sub: string;
  email?: string;
  name?: string;
  method: AuthMethod;
}

export interface AuthResponse {
  token: string;
  expires_at: number;
  user: SessionUser;
}

export interface PublicConfig {
  appName: string;
  googleClientId: string | null;
  devBypassEnabled: boolean;
}

export interface ApiErrorBody {
  error: string;
  details?: string;
}
