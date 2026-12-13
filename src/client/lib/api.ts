import type {
  AuthResponse,
  DeleteRunResponse,
  MetricsResponse,
  PublicConfig,
  RunsResponse,
} from "../../shared/types";

interface RequestOptions {
  method?: string;
  token?: string;
  body?: unknown;
}

interface ErrorPayload {
  error?: string;
  details?: string;
}

export interface MetricsQuery {
  metric?: string;
  split?: string;
  limit?: number;
  before_step?: number;
  before_id?: number;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;

  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const body = (payload ?? {}) as ErrorPayload;
    const message = body.error ?? `Request failed (${response.status})`;
    throw new ApiError(body.details ? `${message}: ${body.details}` : message, response.status);
  }

  return payload as T;
}

export const api = {
  getConfig(): Promise<PublicConfig> {
    return request<PublicConfig>("/api/config");
  },

  loginWithKey(apiKey: string): Promise<AuthResponse> {
    return request<AuthResponse>("/api/auth/key", { method: "POST", body: { apiKey } });
  },

  loginWithGoogle(credential: string): Promise<AuthResponse> {
    return request<AuthResponse>("/api/auth/google", { method: "POST", body: { credential } });
  },

  loginDev(): Promise<AuthResponse> {
    return request<AuthResponse>("/api/auth/dev", { method: "POST" });
  },

  listRuns(token: string): Promise<RunsResponse> {
    return request<RunsResponse>("/api/runs", { token });
  },

  getMetrics(token: string, runId: string, query: MetricsQuery = {}): Promise<MetricsResponse> {
    const params = new URLSearchParams();
    if (query.metric) params.set("metric", query.metric);
    if (query.split) params.set("split", query.split);
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.before_step !== undefined) params.set("before_step", String(query.before_step));
    if (query.before_id !== undefined) params.set("before_id", String(query.before_id));
    const suffix = params.size > 0 ? `?${params.toString()}` : "";
    return request<MetricsResponse>(`/api/runs/${encodeURIComponent(runId)}/metrics${suffix}`, {
      token,
    });
  },

  deleteRun(token: string, runId: string): Promise<DeleteRunResponse> {
    return request<DeleteRunResponse>(`/api/runs/${encodeURIComponent(runId)}`, {
      token,
      method: "DELETE",
    });
  },
};
