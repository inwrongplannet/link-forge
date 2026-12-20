import type { Analytics } from "./api";

export const RANGES = [7, 14, 30, 90] as const;
export type Range = (typeof RANGES)[number];

// The API groups clicks by UTC day and leaves out days without any, so fill those in with zero.
export function lastDays(daily: Analytics["daily_clicks"], n: number) {
  const byDate = new Map(daily.map((d) => [d.date, d.clicks]));
  return Array.from({ length: n }, (_, i) => {
    const date = new Date(Date.now() - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { date, clicks: byDate.get(date) ?? 0 };
  });
}

export function niceMax(max: number) {
  return Math.max(4, Math.ceil(max / 4) * 4);
}

export interface Slice { label: string; count: number }

function merge(data: Record<string, number>, name: (k: string) => string): Slice[] {
  const out = new Map<string, number>();
  for (const [k, v] of Object.entries(data)) out.set(name(k), (out.get(name(k)) ?? 0) + v);
  return [...out].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

// "Chrome 130.0.0" and "Chrome 129.0.1" are one browser to a person reading a chart.
export const browsers = (d: Record<string, number>) =>
  merge(d, (k) => (k === "unknown" ? "Unknown" : k.replace(/\s+v?\d[\d.]*$/, "")));

export const devices = (d: Record<string, number>) =>
  merge(d, (k) => (k === "unknown" ? "Unknown" : k.charAt(0).toUpperCase() + k.slice(1)));

export const referrers = (d: Record<string, number>) =>
  merge(d, (k) => {
    if (k === "unknown") return "Direct or unknown";
    try { return new URL(k).hostname.replace(/^www\./, ""); } catch { return k.length > 40 ? k.slice(0, 40) + "…" : k; }
  });

export function topWithOther(slices: Slice[], n = 5): Slice[] {
  if (slices.length <= n) return slices;
  const rest = slices.slice(n).reduce((s, x) => s + x.count, 0);
  return [...slices.slice(0, n), { label: "Other", count: rest }];
}
