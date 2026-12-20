import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useLocation, useParams } from "react-router-dom";
import { api, ApiError, type Analytics, type Link } from "../api";
import { fmtDate, fmtNum, isExpired } from "../util";

async function findLink(id: string): Promise<Link | null> {
  for (let page = 1; page <= 10; page++) {
    const batch = await api.listLinks({ page, page_size: 100 });
    const hit = batch.find((l) => l.id === id);
    if (hit) return hit;
    if (batch.length < 100) break;
  }
  return null;
}

// The API groups clicks by UTC day and leaves out days without any, so fill those in with zero.
function lastDays(daily: Analytics["daily_clicks"], n: number) {
  const byDate = new Map(daily.map((d) => [d.date, d.clicks]));
  return Array.from({ length: n }, (_, i) => {
    const date = new Date(Date.now() - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { date, clicks: byDate.get(date) ?? 0 };
  });
}

function Breakdown({ title, data }: { title: string; data: Record<string, number> }) {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const total = Object.values(data).reduce((a, b) => a + b, 0);
  return (
    <div>
      <h3>{title}</h3>
      {entries.length === 0 && <p className="muted small">No data yet.</p>}
      {entries.map(([k, v]) => (
        <div className="bar-row" key={k}>
          <span className="bar-label" title={k}>{k}</span>
          <span className="bar-track"><i style={{ width: `${(v / total) * 100}%` }} /></span>
          <span className="bar-pct">{Math.round((v / total) * 100)}%</span>
        </div>
      ))}
    </div>
  );
}

export default function LinkDetailPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const [link, setLink] = useState<Link | null>((location.state as { link?: Link } | null)?.link ?? null);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [a, l] = await Promise.all([api.analytics(id), link ? Promise.resolve(link) : findLink(id)]);
      setData(a);
      if (l) setLink(l);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load analytics.");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const status = !link?.is_active ? "Inactive" : isExpired(link.expires_at) ? "Expired" : "Active";
  const days = lastDays(data?.daily_clicks ?? [], 14);
  const max = Math.max(1, ...days.map((d) => d.clicks));
  const last7 = days.slice(-7).reduce((s, d) => s + d.clicks, 0);

  return (
    <>
      <RouterLink to="/" className="back">&larr; My links</RouterLink>
      <div className="detail-head">
        <div>
          <h1>
            <span className="short-text">{link ? link.short_url.replace(/^https?:\/\//, "") : "Link"}</span>
            {link && <span className={`pill ${status === "Active" ? "ok" : ""}`}>{status}</span>}
          </h1>
          {link && <div className="muted orig-line">{link.original_url}</div>}
        </div>
        <button onClick={load} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
      </div>
      {error && <div className="banner danger" role="alert">{error}</div>}

      {data && (
        <>
          <div className="stats">
            <div className="stat"><small>Total clicks</small><b>{fmtNum(data.total_clicks)}</b></div>
            <div className="stat"><small>Last 7 days</small><b>{fmtNum(last7)}</b></div>
            <div className="stat"><small>Created</small><b className="sm">{link ? fmtDate(link.created_at) : "-"}</b></div>
          </div>

          <h3>Clicks per day, last 14 days</h3>
          {data.total_clicks === 0 ? (
            <p className="muted small">No clicks yet. Open the short link and refresh.</p>
          ) : (
            <div className="chart" role="img" aria-label="Clicks per day">
              {days.map((d) => (
                <div className="chart-col" key={d.date} title={`${d.date}: ${d.clicks} clicks`}>
                  <span className="chart-n">{d.clicks}</span>
                  <i style={{ height: Math.round((d.clicks / max) * 120) }} />
                  <span className="chart-d">{new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
                </div>
              ))}
            </div>
          )}

          <div className="breakdowns">
            <Breakdown title="Browsers" data={data.top_browsers} />
            <Breakdown title="Devices" data={data.top_devices} />
            <Breakdown title="Referrers" data={data.top_referrers} />
          </div>
          <p className="muted small">Clicks are counted in batches, so the newest ones can take a few seconds to show up.</p>
        </>
      )}
    </>
  );
}
