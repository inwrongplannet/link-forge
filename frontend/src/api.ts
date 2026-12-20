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

export interface Summary { total_links: number; active_links: number; total_clicks: number }

export type ListParams = { q?: string; sort_by?: string; order?: string; page?: number; page_size?: number };

export interface FieldError { field: string; message: string }

// message is the server's own wording. Screens show messages.ts explain() instead, which uses
// status, fields and retryAfter to say something more useful.
export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: FieldError[] = [], public retryAfter?: number) {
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

function parseError(status: number, body: any, res: Response): ApiError {
  const retryAfter = Number(res.headers.get("Retry-After")) || undefined;
  // Validation errors come as {details: [{field, message}]}, others as {detail} or {message}.
  const fields: FieldError[] = Array.isArray(body?.details)
    ? body.details.map((d: any) => ({ field: String(d.field ?? ""), message: String(d.message ?? "") }))
    : [];
  const text = fields.length
    ? fields.map((f) => f.message).join(" ")
    : typeof body?.detail === "string" ? body.detail
    : typeof body?.message === "string" ? body.message : "";
  return new ApiError(status, text, fields, retryAfter);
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
      if (!res.ok) throw parseError(res.status, null, res);
      const data = await res.json();
      tokens.set(data.access_token, data.refresh_token);
      return true;
    })
    .catch((e) => {
      throw e instanceof ApiError ? e : new ApiError(0, "");
    })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function request<T>(path: string, init?: RequestInit, auth?: boolean, retry?: boolean): Promise<T>;
async function request<T>(path: string, init: RequestInit, auth: boolean, retry: boolean, withHeaders: true): Promise<{ data: T; headers: Headers }>;
async function request<T>(path: string, init: RequestInit = {}, auth = true, retry = true, withHeaders = false): Promise<any> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (auth && tokens.access) headers.set("Authorization", `Bearer ${tokens.access}`);

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "");
  }

  if (res.status === 401 && auth && retry) {
    if (await refreshTokens()) return request<T>(path, init, auth, false, withHeaders as true);
    tokens.clear();
    onSignedOut();
    throw new ApiError(401, "session expired");
  }
  if (res.status === 204) return undefined as T;

  const body = await res.json().catch(() => null);
  if (!res.ok) throw parseError(res.status, body, res);
  return withHeaders ? { data: body as T, headers: res.headers } : (body as T);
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
  async listLinks(p: ListParams): Promise<{ links: Link[]; total: number }> {
    const qs = new URLSearchParams();
    Object.entries(p).forEach(([k, v]) => { if (v !== undefined && v !== "") qs.set(k, String(v)); });
    const { data, headers } = await request<Link[]>(`/api/v1/urls?${qs}`, {}, true, true, true);
    return { links: data, total: Number(headers.get("X-Total-Count") ?? data.length) };
  },
  summary() {
    return request<Summary>("/api/v1/urls/summary");
  },
  updateLink(id: string, patch: { original_url?: string; expires_at?: string | null; is_active?: boolean }) {
    return request<Link>(`/api/v1/urls/${id}`, { method: "PATCH", body: json(patch) });
  },
  createLink(original_url: string, custom_alias?: string, expires_at?: string) {
    return request<Link>("/api/v1/urls", {
      method: "POST",
      body: json({ original_url, custom_alias: custom_alias || null, expires_at: expires_at || null }),
    });
  },
  deleteLink(id: string) {
    return request<void>(`/api/v1/urls/${id}`, { method: "DELETE" });
  },
  analytics(id: string) {
    return request<Analytics>(`/api/v1/urls/${id}/analytics`);
  },
};
