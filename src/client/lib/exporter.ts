import type { MetricPoint, RunSummary } from "../../shared/types";
import { api } from "./api";
import type { DriveFile } from "./google";
import { requestDriveAccessToken, uploadFileToDrive } from "./google";
import { safeFileBase, toCsv } from "./format";

const PAGE_SIZE = 5000;
const MAX_PAGES = 40;

export interface ExportResult {
  files: DriveFile[];
  deletedMetrics: number;
  pointCount: number;
}

export interface ExportOptions {
  token: string;
  run: RunSummary;
  googleClientId: string;
  onProgress?: (message: string) => void;
}

/**
 * Pages backwards through the metrics table using the unique row id cursor, so
 * exports are complete even when multiple points share the same step.
 */
export async function fetchAllMetrics(token: string, runId: string): Promise<MetricPoint[]> {
  const collected: MetricPoint[] = [];
  let beforeId: number | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await api.getMetrics(token, runId, {
      limit: PAGE_SIZE,
      before_id: beforeId,
    });
    collected.unshift(...response.points);
    if (response.next_before_id === null) {
      return collected.sort(
        (left, right) => left.step - right.step || left.timestamp - right.timestamp,
      );
    }
    beforeId = response.next_before_id;
  }

  throw new Error(
    "Run is too large to export safely in one pass (200,000 point limit). Nothing was deleted.",
  );
}

export async function exportRunToDrive(options: ExportOptions): Promise<ExportResult> {
  const { token, run, googleClientId, onProgress } = options;

  onProgress?.("Authorizing Google Drive…");
  const accessToken = await requestDriveAccessToken(googleClientId);

  onProgress?.("Downloading metrics from D1…");
  const points = await fetchAllMetrics(token, run.id);

  const exportedAt = new Date().toISOString();
  const bundle = JSON.stringify({ exported_at: exportedAt, run, points }, null, 2);
  const csv = toCsv(points);
  const baseName = `${safeFileBase(run.name ?? run.id)}--${safeFileBase(run.id)}`;

  onProgress?.(`Uploading JSON (${points.length.toLocaleString()} points)…`);
  const jsonFile = await uploadFileToDrive(accessToken, {
    name: `${baseName}.json`,
    mimeType: "application/json",
    content: bundle,
  });

  onProgress?.("Uploading CSV…");
  const csvFile = await uploadFileToDrive(accessToken, {
    name: `${baseName}.csv`,
    mimeType: "text/csv",
    content: csv,
  });

  onProgress?.("Uploads complete — pruning the run from D1…");
  const deletion = await api.deleteRun(token, run.id);

  return { files: [jsonFile, csvFile], deletedMetrics: deletion.deleted_metrics, pointCount: points.length };
}
