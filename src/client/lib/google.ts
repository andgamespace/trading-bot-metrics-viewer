const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";
const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

let gisPromise: Promise<GoogleApi> | null = null;
let cachedDriveToken: { token: string; expiresAt: number } | null = null;

export function loadGoogleIdentity(): Promise<GoogleApi> {
  if (window.google?.accounts) return Promise.resolve(window.google);
  if (!gisPromise) {
    gisPromise = new Promise<GoogleApi>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (window.google?.accounts) resolve(window.google);
        else reject(new Error("Google Identity Services failed to initialize."));
      };
      script.onerror = () => {
        gisPromise = null;
        reject(new Error("Could not load Google Identity Services."));
      };
      document.head.appendChild(script);
    });
  }
  return gisPromise;
}

export async function requestDriveAccessToken(clientId: string): Promise<string> {
  if (cachedDriveToken && cachedDriveToken.expiresAt - 60_000 > Date.now()) {
    return cachedDriveToken.token;
  }
  const google = await loadGoogleIdentity();

  return new Promise<string>((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_FILE_SCOPE,
      callback: (response) => {
        if (!response.access_token) {
          reject(
            new Error(
              response.error_description ??
                response.error ??
                "Google Drive authorization was denied.",
            ),
          );
          return;
        }
        const expiresIn = Number(response.expires_in ?? 3600);
        cachedDriveToken = {
          token: response.access_token,
          expiresAt: Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000,
        };
        resolve(response.access_token);
      },
      error_callback: (error) => {
        reject(new Error(error.message ?? error.type ?? "Google Drive authorization failed."));
      },
    });
    client.requestAccessToken({ prompt: "" });
  });
}

export interface DriveFile {
  id: string;
  name: string;
  webViewLink?: string;
}

interface DriveUploadInput {
  name: string;
  mimeType: string;
  content: string;
}

export async function uploadFileToDrive(
  accessToken: string,
  file: DriveUploadInput,
): Promise<DriveFile> {
  const boundary = `tbmv_${crypto.randomUUID()}`;
  const metadata = { name: file.name, mimeType: file.mimeType };
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${file.mimeType}; charset=UTF-8`,
    "",
    file.content,
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const response = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink",
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );

  const text = await response.text();
  if (!response.ok) {
    let message = `Google Drive upload failed (${response.status}).`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      // Keep the generic message when Drive returns a non-JSON body.
    }
    throw new Error(message);
  }

  return JSON.parse(text) as DriveFile;
}
