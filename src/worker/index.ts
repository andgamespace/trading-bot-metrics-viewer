import { fail, HttpError, json } from "./http";
import {
  requireAuthSecrets,
  requireIngestKey,
  requireSession,
  signSession,
  timingSafeEqual,
  verifyGoogleCredential,
} from "./auth";
import type {
  IngestResponse,
  MetricPoint,
  MetricsResponse,
  MetricSummary,
  PublicConfig,
  RunStatus,
  RunSummary,
  RunsResponse,
} from "../shared/types";

const APP_NAME = "Trading Bot Metrics Viewer";
const MAX_POINTS_PER_INGEST = 1000;
const RUNS_LIMIT = 50;
const DEFAULT_METRICS_LIMIT = 500;
const MAX_METRICS_LIMIT = 5000;
const MAX_TIMESTAMP_MS = 8.64e15;
const SPLIT_VALUES = ["train", "val", "test", "eval", "paper"] as const;
const SPLITS: ReadonlySet<string> = new Set(SPLIT_VALUES);
const SPLIT_HINT = SPLIT_VALUES.join(", ");
const RUN_STATUS_VALUES = ["running", "completed", "failed", "pruned", "rejected"] as const;
const RUN_STATUSES: ReadonlySet<string> = new Set(RUN_STATUS_VALUES);
const RUN_STATUS_HINT = RUN_STATUS_VALUES.join(", ");
const RUN_STATUS_ALIASES: Readonly<Record<string, RunStatus>> = { promoted: "completed" };
const METRIC_NAME_PATTERN = /^[A-Za-z0-9_.:/-]{1,128}$/;

interface RunRow {
  id: string;
  name: string | null;
  stage: string | null;
  model_type: string | null;
  status: string | null;
  started_at: number | null;
  ended_at: number | null;
  remaining_balance_usd: number | null;
}

interface MetricAggRow {
  run_id: string;
  metric_name: string;
  point_count: number;
  min_step: number;
  max_step: number;
  last_timestamp: number | null;
}

interface LatestMetricRow {
  run_id: string;
  metric_name: string;
  step: number;
  metric_value: number;
  timestamp: number;
}

interface MetricRow extends MetricPoint {
  id: number;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof HttpError) {
        return fail(error.status, error.message, error.details);
      }
      console.error("Unhandled worker error", error);
      return fail(500, "Internal server error");
    }
  },
};

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const path = normalizePath(url.pathname);

  if (path === "/api/config" && method === "GET") return handleConfig(env);
  if (path === "/api/auth/key" && method === "POST") return handleKeyLogin(request, env);
  if (path === "/api/auth/google" && method === "POST") return handleGoogleLogin(request, env);
  if (path === "/api/auth/dev" && method === "POST") return handleDevLogin(env);
  if (path === "/api/ingest" && method === "POST") return handleIngest(request, env);
  if (path === "/api/runs" && method === "GET") return handleListRuns(request, env);

  const metricsMatch = path.match(/^\/api\/runs\/([^/]+)\/metrics$/);
  if (metricsMatch) {
    const runId = decodeURIComponent(metricsMatch[1]);
    if (method === "GET") return handleGetMetrics(request, env, runId, url);
    throw new HttpError(405, "Method not allowed");
  }

  const runMatch = path.match(/^\/api\/runs\/([^/]+)$/);
  if (runMatch) {
    const runId = decodeURIComponent(runMatch[1]);
    if (method === "DELETE") return handleDeleteRun(request, env, runId);
    throw new HttpError(405, "Method not allowed");
  }

  throw new HttpError(404, "Not found");
}

function normalizePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.replace(/\/+$/, "") || "/";
  }
  return pathname;
}

function handleConfig(env: Env): Response {
  const config: PublicConfig = {
    appName: APP_NAME,
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || null,
    devBypassEnabled: !env.GOOGLE_CLIENT_ID && env.DEV_BYPASS === "1",
  };
  return json(config);
}

async function handleKeyLogin(request: Request, env: Env): Promise<Response> {
  // Report missing secrets as a configuration error before touching the body, so
  // an operator sees "Server auth secret not configured" instead of "Invalid key".
  const { ingestKey } = requireAuthSecrets(env);

  const body = await readJson<{ apiKey?: unknown }>(request);
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey) throw new HttpError(400, "apiKey is required");
  if (!timingSafeEqual(apiKey, ingestKey)) {
    throw new HttpError(401, "Invalid API key");
  }
  const session = await signSession(env, { sub: "api-key", name: "API key session", method: "api-key" });
  return json(session);
}

async function handleGoogleLogin(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ credential?: unknown }>(request);
  const credential = typeof body.credential === "string" ? body.credential.trim() : "";
  if (!credential) throw new HttpError(400, "credential is required");
  const user = await verifyGoogleCredential(env, credential);
  return json(await signSession(env, user));
}

async function handleDevLogin(env: Env): Promise<Response> {
  if (env.GOOGLE_CLIENT_ID) {
    throw new HttpError(403, "Local dev bypass is disabled because Google sign-in is configured");
  }
  if (env.DEV_BYPASS !== "1") {
    throw new HttpError(403, "Local dev bypass is disabled (set DEV_BYPASS=1 in .dev.vars)");
  }
  const session = await signSession(env, { sub: "local-dev", name: "Local developer", method: "dev" });
  return json(session);
}

const RUN_UPSERT_SQL = `
  INSERT INTO runs (id, name, stage, model_type, status, started_at, ended_at, remaining_balance_usd, config_json)
  VALUES (?1, COALESCE(?2, ?1), ?3, ?4, COALESCE(?5, 'running'), COALESCE(?6, ?9), ?7, ?8, ?10)
  ON CONFLICT(id) DO UPDATE SET
    name = COALESCE(?2, runs.name),
    stage = COALESCE(?3, runs.stage),
    model_type = COALESCE(?4, runs.model_type),
    status = COALESCE(?5, runs.status),
    started_at = COALESCE(runs.started_at, ?6),
    ended_at = COALESCE(?7, runs.ended_at),
    remaining_balance_usd = COALESCE(?8, runs.remaining_balance_usd),
    config_json = COALESCE(?10, runs.config_json)
`;

const METRIC_INSERT_SQL = `
  INSERT INTO metrics (run_id, step, epoch, split, metric_name, metric_value, timestamp)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
`;

interface NormalizedRunMeta {
  name: string | null;
  stage: string | null;
  model_type: string | null;
  status: RunStatus | null;
  started_at: number | null;
  ended_at: number | null;
  remaining_balance_usd: number | null;
  config_json: string | null;
}

interface NormalizedPoint {
  step: number;
  epoch: number | null;
  split: string | null;
  metric_name: string;
  metric_value: number;
  timestamp: number;
}

async function handleIngest(request: Request, env: Env): Promise<Response> {
  requireIngestKey(request, env);

  const body = await readJson<{
    run_id?: unknown;
    run_meta?: unknown;
    points?: unknown;
    remaining_balance_usd?: unknown;
  }>(request);
  const runId = typeof body.run_id === "string" ? body.run_id.trim() : "";
  if (!runId || runId.length > 128) {
    throw new HttpError(400, "run_id must be a non-empty string of at most 128 characters");
  }
  if (!Array.isArray(body.points)) {
    throw new HttpError(400, "points must be an array");
  }
  if (body.points.length > MAX_POINTS_PER_INGEST) {
    throw new HttpError(
      413,
      `Too many points in one request (max ${MAX_POINTS_PER_INGEST}); flush more often`,
    );
  }
  if (body.points.length === 0 && !isPlainObject(body.run_meta)) {
    throw new HttpError(
      400,
      "points must be a non-empty array (or send run_meta for a status-only update)",
    );
  }

  const now = Date.now();
  const meta = normalizeRunMeta(body.run_meta, body.remaining_balance_usd, now);
  const points = body.points.map((point, index) => normalizePoint(point, index, now));

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(RUN_UPSERT_SQL).bind(
      runId,
      meta.name,
      meta.stage,
      meta.model_type,
      meta.status,
      meta.started_at,
      meta.ended_at,
      meta.remaining_balance_usd,
      now,
      meta.config_json,
    ),
  ];
  for (const point of points) {
    statements.push(
      env.DB.prepare(METRIC_INSERT_SQL).bind(
        runId,
        point.step,
        point.epoch,
        point.split,
        point.metric_name,
        point.metric_value,
        point.timestamp,
      ),
    );
  }

  await env.DB.batch(statements);

  const response: IngestResponse = { ok: true, run_id: runId, inserted: points.length };
  return json(response);
}

async function handleListRuns(request: Request, env: Env): Promise<Response> {
  await requireSession(request, env);

  const runsResult = await env.DB.prepare(
    `SELECT id, name, stage, model_type, status, started_at, ended_at, remaining_balance_usd
       FROM runs
      ORDER BY CASE WHEN status = 'running' THEN 0 ELSE 1 END, COALESCE(started_at, 0) DESC
      LIMIT ?1`,
  )
    .bind(RUNS_LIMIT)
    .all<RunRow>();
  const rows = runsResult.results ?? [];
  if (rows.length === 0) {
    const empty: RunsResponse = { runs: [] };
    return json(empty);
  }

  const placeholders = rows.map((_, index) => `?${index + 1}`).join(", ");
  const ids = rows.map((row) => row.id);

  const aggregates = await env.DB.prepare(
    `SELECT run_id, metric_name, COUNT(*) AS point_count, MIN(step) AS min_step,
            MAX(step) AS max_step, MAX(timestamp) AS last_timestamp
       FROM metrics
      WHERE run_id IN (${placeholders})
      GROUP BY run_id, metric_name`,
  )
    .bind(...ids)
    .all<MetricAggRow>();

  const latest = await env.DB.prepare(
    `SELECT run_id, metric_name, step, metric_value, timestamp
       FROM (
         SELECT run_id, metric_name, step, metric_value, timestamp,
                ROW_NUMBER() OVER (PARTITION BY run_id, metric_name ORDER BY step DESC, id DESC) AS rn
           FROM metrics
          WHERE run_id IN (${placeholders})
       )
      WHERE rn = 1`,
  )
    .bind(...ids)
    .all<LatestMetricRow>();

  const latestByMetric = new Map<string, LatestMetricRow>();
  for (const row of latest.results ?? []) {
    latestByMetric.set(`${row.run_id}\u0000${row.metric_name}`, row);
  }

  const metricsByRun = new Map<string, MetricSummary[]>();
  for (const row of aggregates.results ?? []) {
    const latestRow = latestByMetric.get(`${row.run_id}\u0000${row.metric_name}`);
    const list = metricsByRun.get(row.run_id) ?? [];
    list.push({
      name: row.metric_name,
      point_count: Number(row.point_count),
      min_step: Number(row.min_step),
      max_step: Number(row.max_step),
      latest_value: latestRow ? Number(latestRow.metric_value) : null,
      latest_step: latestRow ? Number(latestRow.step) : null,
      latest_timestamp: latestRow
        ? Number(latestRow.timestamp)
        : row.last_timestamp === null
          ? null
          : Number(row.last_timestamp),
    });
    metricsByRun.set(row.run_id, list);
  }

  const runs: RunSummary[] = rows.map((row) => {
    const metrics = (metricsByRun.get(row.id) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    const metricCount = metrics.reduce((sum, metric) => sum + metric.point_count, 0);
    let lastTimestamp: number | null = null;
    for (const metric of metrics) {
      if (metric.latest_timestamp === null) continue;
      if (lastTimestamp === null || metric.latest_timestamp > lastTimestamp) {
        lastTimestamp = metric.latest_timestamp;
      }
    }
    return {
      id: row.id,
      name: row.name,
      stage: row.stage,
      model_type: row.model_type,
      status: row.status,
      started_at: row.started_at,
      ended_at: row.ended_at,
      remaining_balance_usd:
        row.remaining_balance_usd === null ? null : Number(row.remaining_balance_usd),
      metric_count: metricCount,
      last_timestamp: lastTimestamp,
      metrics,
    };
  });

  const response: RunsResponse = { runs };
  return json(response);
}


async function handleGetMetrics(
  request: Request,
  env: Env,
  runId: string,
  url: URL,
): Promise<Response> {
  await requireSession(request, env);

  const run = await env.DB.prepare("SELECT id FROM runs WHERE id = ?1")
    .bind(runId)
    .first<{ id: string }>();
  if (!run) throw new HttpError(404, "Run not found");

  const metric = url.searchParams.get("metric");
  if (metric !== null && !METRIC_NAME_PATTERN.test(metric)) {
    throw new HttpError(400, "Invalid metric filter");
  }
  const split = url.searchParams.get("split");
  if (split !== null && split !== "" && !SPLITS.has(split)) {
    throw new HttpError(400, `split must be one of ${SPLIT_HINT}`);
  }
  const limit = clampInt(url.searchParams.get("limit"), DEFAULT_METRICS_LIMIT, 1, MAX_METRICS_LIMIT);
  const beforeStep = optionalQueryInt(url.searchParams.get("before_step"), "before_step");
  const beforeId = optionalQueryInt(url.searchParams.get("before_id"), "before_id");

  const where = ["run_id = ?1"];
  const params: Array<string | number> = [runId];
  if (metric) {
    params.push(metric);
    where.push(`metric_name = ?${params.length}`);
  }
  if (split) {
    params.push(split);
    where.push(`split = ?${params.length}`);
  }
  if (beforeStep !== null) {
    params.push(beforeStep);
    where.push(`step < ?${params.length}`);
  }
  if (beforeId !== null) {
    params.push(beforeId);
    where.push(`id < ?${params.length}`);
  }
  params.push(limit);
  const limitPlaceholder = `?${params.length}`;

  const result = await env.DB.prepare(
    `SELECT id, step, epoch, split, metric_name, metric_value, timestamp
       FROM metrics
      WHERE ${where.join(" AND ")}
      ORDER BY step DESC, id DESC
      LIMIT ${limitPlaceholder}`,
  )
    .bind(...params)
    .all<MetricRow>();

  const rows = (result.results ?? []).map((row) => ({
    ...row,
    step: Number(row.step),
    epoch: row.epoch === null ? null : Number(row.epoch),
    metric_value: Number(row.metric_value),
    timestamp: Number(row.timestamp),
  }));

  const points: MetricPoint[] = rows
    .map((row) => ({
      step: row.step,
      epoch: row.epoch,
      split: row.split,
      metric_name: row.metric_name,
      metric_value: row.metric_value,
      timestamp: row.timestamp,
    }))
    .reverse();

  let nextBeforeStep: number | null = null;
  let nextBeforeId: number | null = null;
  if (rows.length === limit) {
    nextBeforeStep = rows[0].step;
    nextBeforeId = rows[0].id;
    for (const row of rows) {
      if (row.step < nextBeforeStep) nextBeforeStep = row.step;
      if (row.id < nextBeforeId) nextBeforeId = row.id;
    }
  }

  const response: MetricsResponse = {
    run_id: runId,
    points,
    next_before_step: nextBeforeStep,
    next_before_id: nextBeforeId,
  };
  return json(response);
}

async function handleDeleteRun(request: Request, env: Env, runId: string): Promise<Response> {
  await requireSession(request, env);

  const run = await env.DB.prepare("SELECT id FROM runs WHERE id = ?1")
    .bind(runId)
    .first<{ id: string }>();
  if (!run) throw new HttpError(404, "Run not found");

  const [metricsDeletion, runDeletion] = await env.DB.batch([
    env.DB.prepare("DELETE FROM metrics WHERE run_id = ?1").bind(runId),
    env.DB.prepare("DELETE FROM runs WHERE id = ?1").bind(runId),
  ]);

  return json({
    ok: true,
    run_id: runId,
    deleted_metrics: Number(metricsDeletion.meta.changes ?? 0),
    deleted_runs: Number(runDeletion.meta.changes ?? 0),
  });
}


async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
}

function normalizeRunMeta(
  input: unknown,
  fallbackBalance: unknown,
  now: number,
): NormalizedRunMeta {
  const empty: NormalizedRunMeta = {
    name: null,
    stage: null,
    model_type: null,
    status: null,
    started_at: null,
    ended_at: null,
    remaining_balance_usd: null,
    config_json: null,
  };
  if (input === undefined || input === null) {
    return {
      ...empty,
      remaining_balance_usd: optionalNumber(fallbackBalance, "remaining_balance_usd"),
    };
  }
  if (!isPlainObject(input)) {
    throw new HttpError(400, "run_meta must be an object");
  }
  const meta = input;
  let configJson: string | null = null;
  if (meta.config_json !== undefined && meta.config_json !== null) {
    configJson =
      typeof meta.config_json === "string" ? meta.config_json : JSON.stringify(meta.config_json);
    if (configJson.length > 100_000) {
      throw new HttpError(413, "run_meta.config_json is too large (max 100 KB)");
    }
  }

  const status = normalizeRunStatus(meta.status);
  // The Python tracking hook sends an ISO-8601 `run_meta.timestamp`; use it as
  // the first-seen start time so live runs appear with a real clock.
  const startedAt =
    optionalInt(meta.started_at, "run_meta.started_at") ?? parseIsoTimestamp(meta.timestamp);
  const endedAt =
    optionalInt(meta.ended_at, "run_meta.ended_at") ??
    (status !== null && status !== "running" ? now : null);

  return {
    name: optionalString(meta.name, "run_meta.name", 200),
    stage: optionalString(meta.stage, "run_meta.stage", 128),
    model_type: optionalString(meta.model_type, "run_meta.model_type", 64),
    status,
    started_at: startedAt,
    ended_at: endedAt,
    remaining_balance_usd:
      optionalNumber(meta.remaining_balance_usd, "run_meta.remaining_balance_usd") ??
      optionalNumber(fallbackBalance, "remaining_balance_usd"),
    config_json: configJson,
  };
}

function normalizeRunStatus(value: unknown): RunStatus | null {
  const raw = optionalString(value, "run_meta.status", 32);
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const alias = RUN_STATUS_ALIASES[lower];
  if (alias) return alias;
  if (RUN_STATUSES.has(lower)) return lower as RunStatus;
  throw new HttpError(400, `run_meta.status must be one of ${RUN_STATUS_HINT} (got "${raw}")`);
}

function normalizePoint(input: unknown, index: number, now: number): NormalizedPoint {
  if (!isPlainObject(input)) {
    throw new HttpError(400, `points[${index}] must be an object`);
  }
  const point = input;

  const step = requiredInt(point.step, `points[${index}].step`);
  if (step < 0) {
    throw new HttpError(400, `points[${index}].step must be zero or positive`);
  }

  const metricName = typeof point.metric_name === "string" ? point.metric_name.trim() : "";
  if (!metricName || metricName.length > 128) {
    throw new HttpError(
      400,
      `points[${index}].metric_name must be a non-empty string of at most 128 characters`,
    );
  }

  // Canonical contract uses `value`; `metric_value` remains supported. Prefer the
  // legacy name when both are present so old clients keep their exact semantics.
  const rawValue =
    point.metric_value !== undefined && point.metric_value !== null && point.metric_value !== ""
      ? point.metric_value
      : point.value;
  if (
    rawValue === undefined ||
    rawValue === null ||
    rawValue === "" ||
    typeof rawValue === "boolean"
  ) {
    throw new HttpError(400, `points[${index}].value (or metric_value) must be a finite number`);
  }
  const metricValue = typeof rawValue === "number" ? rawValue : Number(rawValue);
  if (!Number.isFinite(metricValue)) {
    throw new HttpError(400, `points[${index}].value (or metric_value) must be a finite number`);
  }

  let split: string | null = null;
  if (point.split !== undefined && point.split !== null && point.split !== "") {
    if (typeof point.split !== "string") {
      throw new HttpError(400, `points[${index}].split must be one of ${SPLIT_HINT}`);
    }
    split = point.split.toLowerCase();
    if (!SPLITS.has(split)) {
      throw new HttpError(400, `points[${index}].split must be one of ${SPLIT_HINT}`);
    }
  }

  const epoch =
    point.epoch === undefined || point.epoch === null || point.epoch === ""
      ? null
      : requiredInt(point.epoch, `points[${index}].epoch`);
  if (epoch !== null && epoch < 0) {
    throw new HttpError(400, `points[${index}].epoch must be zero or positive`);
  }

  // Canonical contract uses `ts`; `timestamp` remains supported.
  const rawTimestamp =
    point.ts !== undefined && point.ts !== null && point.ts !== "" ? point.ts : point.timestamp;
  const timestamp =
    rawTimestamp === undefined || rawTimestamp === null || rawTimestamp === ""
      ? now
      : requiredInt(rawTimestamp, `points[${index}].ts (or timestamp)`);
  if (timestamp <= 0 || timestamp > MAX_TIMESTAMP_MS) {
    throw new HttpError(
      400,
      `points[${index}].ts must be a positive epoch timestamp in milliseconds`,
    );
  }

  return {
    step,
    epoch,
    split,
    metric_name: metricName,
    metric_value: metricValue,
    timestamp,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalNumber(value: unknown, field: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "boolean") {
    throw new HttpError(400, `${field} must be a finite number`);
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new HttpError(400, `${field} must be a finite number`);
  }
  return parsed;
}

/** Parses the optional ISO-8601 `run_meta.timestamp`; malformed values are ignored. */
function parseIsoTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}


function clampInt(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = value === null || value === "" ? Number.NaN : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function optionalQueryInt(value: string | null, field: string): number | null {
  if (value === null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new HttpError(400, `${field} must be a non-negative integer`);
  }
  return parsed;
}

function optionalString(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, `${field} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) {
    throw new HttpError(400, `${field} must be at most ${maxLength} characters`);
  }
  return trimmed;
}

function optionalInt(value: unknown, field: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new HttpError(400, `${field} must be a non-negative integer`);
  }
  return parsed;
}

function requiredInt(value: unknown, field: string): number {
  if (value === undefined || value === null || value === "") {
    throw new HttpError(400, `${field} must be an integer`);
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed)) throw new HttpError(400, `${field} must be an integer`);
  return parsed;
}

