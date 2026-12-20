export interface Link {
  id: string;
  short_code: string;
  short_url: string;
  original_url: string;
  is_active: boolean;
  click_count: number;
  expires_at: string | null;
  created_at: string;
}

export interface Analytics {
  total_clicks: number;
  daily_clicks: { date: string; clicks: number }[];
  top_browsers: Record<string, number>;
  top_devices: Record<string, number>;
  top_referrers: Record<string, number>;
}

export type ListParams = { q?: string; sort_by?: string; order?: string; page?: number; page_size?: number };

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const ACCESS = "lf.access";
const REFRESH = "lf.refresh";

export const tokens = {
  get access() { return localStorage.getItem(ACCESS); },
  get refresh() { return localStorage.getItem(REFRESH); },
  set(access: string, refresh: string) {
    localStorage.setItem(ACCESS, access);
    localStorage.setItem(REFRESH, refresh);
  },
  clear() {
    localStorage.removeItem(ACCESS);
    localStorage.removeItem(REFRESH);
  },
};

let onSignedOut: () => void = () => {};
export function setSignedOutHandler(fn: () => void) { onSignedOut = fn; }

function friendlyError(status: number, body: any, res: Response): string {
  if (status === 429 || status === 503) {
    const wait = res.headers.get("Retry-After");
    const when = wait ? `Try again in ${wait} seconds.` : "Try again in a moment.";
    return status === 429 ? `Too many requests. ${when}` : `The server is busy. ${when}`;
  }
  // Validation errors come as {details: [{field, message}]}, everything else as {detail} or {message}.
  if (Array.isArray(body?.details)) {
    return body.details
      .map((d: any) => String(d.message ?? "Invalid value").replace(/^Value error, /, "").replace(/\.?$/, "."))
      .join(" ");
  }
  if (typeof body?.detail === "string") return body.detail;
  if (typeof body?.message === "string") return body.message;
  return "Something went wrong. Try again.";
}

let refreshing: Promise<boolean> | null = null;

// false means the session is over. A busy server or a lost connection throws instead,
// so a temporary failure never signs the user out.
async function refreshTokens(): Promise<boolean> {
  const refresh = tokens.refresh;
  if (!refresh) return false;
  refreshing ??= fetch("/api/v1/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refresh }),
  })
    .then(async (res) => {
      if (res.status === 401 || res.status === 422) return false;
      if (!res.ok) throw new ApiError(res.status, friendlyError(res.status, null, res));
      const data = await res.json();
      tokens.set(data.access_token, data.refresh_token);
      return true;
    })
    .catch((e) => {
      throw e instanceof ApiError ? e : new ApiError(0, "Can't reach the server. Check your connection.");
    })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function request<T>(path: string, init: RequestInit = {}, auth = true, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (auth && tokens.access) headers.set("Authorization", `Bearer ${tokens.access}`);

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection.");
  }

  if (res.status === 401 && auth && retry) {
    if (await refreshTokens()) return request<T>(path, init, auth, false);
    tokens.clear();
    onSignedOut();
    throw new ApiError(401, "Your session expired. Sign in again.");
  }
  if (res.status === 204) return undefined as T;

  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, friendlyError(res.status, body, res));
  return body as T;
}

const json = (data: unknown) => JSON.stringify(data);

export const api = {
  async login(email: string, password: string) {
    const d = await request<{ access_token: string; refresh_token: string }>(
      "/api/v1/auth/login", { method: "POST", body: json({ email, password }) }, false);
    tokens.set(d.access_token, d.refresh_token);
  },
  async register(username: string, email: string, password: string) {
    await request("/api/v1/auth/register", { method: "POST", body: json({ username, email, password }) }, false);
    await api.login(email, password);
  },
  listLinks(p: ListParams) {
    const qs = new URLSearchParams();
    Object.entries(p).forEach(([k, v]) => { if (v !== undefined && v !== "") qs.set(k, String(v)); });
    return request<Link[]>(`/api/v1/urls?${qs}`);
  },
  createLink(original_url: string, custom_alias?: string, expires_at?: string) {
    return request<Link>("/api/v1/urls", {
      method: "POST",
      body: json({ original_url, custom_alias: custom_alias || null, expires_at: expires_at || null }),
    });
  },
  setActive(id: string, is_active: boolean) {
    return request<Link>(`/api/v1/urls/${id}`, { method: "PATCH", body: json({ is_active }) });
  },
  deleteLink(id: string) {
    return request<void>(`/api/v1/urls/${id}`, { method: "DELETE" });
  },
  analytics(id: string) {
    return request<Analytics>(`/api/v1/urls/${id}/analytics`);
  },
};
