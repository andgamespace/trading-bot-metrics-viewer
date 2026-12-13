// Minimal typings for Google Identity Services loaded from
// https://accounts.google.com/gsi/client. Ambient declarations (no imports) so
// `window.google` is typed across the client project.

interface GoogleCredentialResponse {
  credential: string;
  select_by?: string;
}

interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
  ux_mode?: "popup" | "redirect";
}

interface GoogleButtonOptions {
  theme?: "outline" | "filled_blue" | "filled_black";
  size?: "large" | "medium" | "small";
  text?: "signin_with" | "signup_with" | "continue_with" | "signin";
  shape?: "rectangular" | "pill" | "circle" | "square";
  logo_alignment?: "left" | "center";
  width?: number;
}

interface GoogleIdentityServices {
  initialize(config: GoogleIdConfiguration): void;
  renderButton(parent: HTMLElement, options?: GoogleButtonOptions): void;
  disableAutoSelect(): void;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken(overrides?: { prompt?: string; login_hint?: string; hd?: string }): void;
}

interface GoogleTokenClientConfig {
  client_id: string;
  scope: string;
  callback: (response: GoogleTokenResponse) => void;
  error_callback?: (error: { type?: string; message?: string }) => void;
}

interface GoogleOAuth2 {
  initTokenClient(config: GoogleTokenClientConfig): GoogleTokenClient;
}

interface GoogleAccounts {
  id: GoogleIdentityServices;
  oauth2: GoogleOAuth2;
}

interface GoogleApi {
  accounts: GoogleAccounts;
}

interface Window {
  google?: GoogleApi;
}
