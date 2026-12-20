import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useLocation, useParams } from "react-router-dom";
import { api, type Analytics, type Link } from "../api";
import { browsers, devices, lastDays, niceMax, RANGES, referrers, topWithOther, type Range, type Slice } from "../analytics";
import EditLinkDialog from "../components/EditLinkDialog";
import QrDialog from "../components/QrDialog";
import { explain } from "../messages";
import { useToast } from "../toast";
import { copyText, fmtDate, fmtDay, fmtNum, isExpired, shortLabel } from "../util";

async function findLink(id: string): Promise<Link | null> {
  for (let page = 1; page <= 10; page++) {
    const { links } = await api.listLinks({ page, page_size: 100 });
    const hit = links.find((l) => l.id === id);
    if (hit) return hit;
    if (links.length < 100) break;
  }
  return null;
}

function Breakdown({ title, slices }: { title: string; slices: Slice[] }) {
  const rows = topWithOther(slices);
  const total = slices.reduce((s, x) => s + x.count, 0);
  return (
    <div>
      <h3>{title}</h3>
      {rows.length === 0 && <p className="muted small">No data yet.</p>}
      {rows.map((r) => (
        <div className="bar-row" key={r.label} title={`${r.label}: ${r.count} click${r.count === 1 ? "" : "s"}`}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track"><i style={{ width: `${(r.count / total) * 100}%` }} /></span>
          <span className="bar-pct">{fmtNum(r.count)} <span className="muted">· {Math.round((r.count / total) * 100)}%</span></span>
        </div>
      ))}
    </div>
  );
}

export default function LinkDetailPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const toast = useToast();
  const [link, setLink] = useState<Link | null>((location.state as { link?: Link } | null)?.link ?? null);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>(14);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [editing, setEditing] = useState(false);
  const [qr, setQr] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [a, l] = await Promise.all([api.analytics(id), link ? Promise.resolve(link) : findLink(id)]);
      setData(a);
      if (l) setLink(l);
      setUpdated(new Date());
    } catch (e) {
      setError(explain(e, "analytics"));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const status = !link?.is_active ? "Inactive" : isExpired(link.expires_at) ? "Expired" : "Active";
  const days = lastDays(data?.daily_clicks ?? [], range);
  const yMax = niceMax(Math.max(0, ...days.map((d) => d.clicks)));
  const inRange = days.reduce((s, d) => s + d.clicks, 0);
  const peak = days.reduce((best, d) => (d.clicks > best.clicks ? d : best), { date: "", clicks: 0 });
  const labelEvery = range <= 14 ? 1 : range <= 30 ? 5 : 15;

  return (
    <>
      <RouterLink to="/" className="back">&larr; My links</RouterLink>
      <div className="detail-head">
        <div>
          <h1>
            <span className="short-text">{link ? shortLabel(link.short_url) : "Link"}</span>
            {link && <span className={`pill ${status === "Active" ? "ok" : ""}`}>{status}</span>}
          </h1>
          {link && (
            <div className="muted orig-line">
              {link.original_url}
              <div className="small">
                Created {fmtDate(link.created_at)}{link.expires_at ? ` · ${isExpired(link.expires_at) ? "Expired" : "Expires"} ${fmtDate(link.expires_at)}` : ""}
              </div>
            </div>
          )}
        </div>
        <div className="head-actions">
          {link && (
            <>
              <button onClick={async () => { if (await copyText(link.short_url)) toast.success("Link copied"); }}>Copy link</button>
              <button onClick={() => setQr(true)}>QR code</button>
              <button onClick={() => setEditing(true)}>Edit</button>
            </>
          )}
          <button onClick={load} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
        </div>
      </div>
      {error && <div className="banner danger" role="alert">{error}</div>}

      {data && (
        <>
          <div className="stats four">
            <div className="stat"><small>Total clicks</small><b>{fmtNum(data.total_clicks)}</b></div>
            <div className="stat"><small>Last {range} days</small><b>{fmtNum(inRange)}</b></div>
            <div className="stat"><small>Busiest day</small><b className="sm">{peak.clicks > 0 ? `${fmtNum(peak.clicks)} on ${fmtDay(peak.date).replace(/ \d{4}$/, "")}` : "–"}</b></div>
            <div className="stat"><small>Average per day</small><b>{(inRange / range).toLocaleString(undefined, { maximumFractionDigits: 1 })}</b></div>
          </div>

          <div className="chart-head">
            <h3>Clicks per day</h3>
            <div className="seg compact" role="group" aria-label="Date range">
              {RANGES.map((r) => (
                <button key={r} className={r === range ? "on" : ""} aria-pressed={r === range} onClick={() => setRange(r)}>{r} days</button>
              ))}
            </div>
          </div>
          {data.total_clicks === 0 ? (
            <p className="muted small">No clicks yet. Open the short link, then refresh.</p>
          ) : (
            <div className="chart-wrap">
              <div className="gridline g-max"><span>{yMax}</span></div>
              <div className="gridline g-mid"><span>{yMax / 2}</span></div>
              <div className="gridline g-base"><span>0</span></div>
              <div className="chart" role="group" aria-label={`Clicks per day, last ${range} days`}>
                {days.map((d, i) => (
                  <div className="chart-col" key={d.date} tabIndex={0} aria-label={`${fmtDay(d.date)}: ${d.clicks} click${d.clicks === 1 ? "" : "s"}`}>
                    <div className="tip"><b>{d.clicks} click{d.clicks === 1 ? "" : "s"}</b><br />{fmtDay(d.date)}</div>
                    <i style={{ height: Math.round((d.clicks / yMax) * 130) }} />
                    <span className="chart-d">{(range - 1 - i) % labelEvery === 0 ? new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="breakdowns">
            <Breakdown title="Browsers" slices={browsers(data.top_browsers)} />
            <Breakdown title="Devices" slices={devices(data.top_devices)} />
            <Breakdown title="Where clicks came from" slices={referrers(data.top_referrers)} />
          </div>
          <p className="muted small">
            Days are in UTC. Clicks are counted in batches, so the newest can take a few seconds to show up.
            {updated && ` Updated ${updated.toLocaleTimeString()}.`}
          </p>
        </>
      )}

      {editing && link && <EditLinkDialog link={link} onClose={() => setEditing(false)} onSaved={setLink} />}
      {qr && link && <QrDialog link={link} onClose={() => setQr(false)} />}
    </>
  );
}
