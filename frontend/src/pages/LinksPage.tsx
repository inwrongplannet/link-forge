import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link as RouterLink } from "react-router-dom";
import { api, type Link, type Summary } from "../api";
import EditLinkDialog from "../components/EditLinkDialog";
import QrDialog from "../components/QrDialog";
import { useConfirm } from "../confirm";
import { explain } from "../messages";
import { useToast } from "../toast";
import { copyText, fmtDate, fmtNum, isExpired, shortLabel } from "../util";

const PAGE_SIZE = 10;

export default function LinksPage() {
  const toast = useToast();
  const confirm = useConfirm();

  const [links, setLinks] = useState<Link[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("created_at");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Link | null>(null);
  const [qr, setQr] = useState<Link | null>(null);
  const [working, setWorking] = useState(false);

  const [url, setUrl] = useState("");
  const [alias, setAlias] = useState("");
  const [expires, setExpires] = useState("");
  const [formError, setFormError] = useState("");
  const [creating, setCreating] = useState(false);

  const latest = useRef(0);
  const allBox = useRef<HTMLInputElement>(null);

  const refreshSummary = useCallback(async () => {
    try { setSummary(await api.summary()); } catch { /* the totals are a nice extra, so a failure here is silent */ }
  }, []);

  const load = useCallback(async () => {
    const id = ++latest.current; // ignore responses that a newer request has overtaken
    setLoading(true);
    setError("");
    try {
      const res = await api.listLinks({ q: query, sort_by: sort, order: sort === "short_code" ? "asc" : "desc", page, page_size: PAGE_SIZE });
      if (id !== latest.current) return;
      if (res.links.length === 0 && page > 1) setPage(Math.max(1, Math.ceil(res.total / PAGE_SIZE)));
      else { setLinks(res.links); setTotal(res.total); }
    } catch (e) {
      if (id === latest.current) setError(explain(e, "loadLinks"));
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, [query, sort, page]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { refreshSummary(); }, [refreshSummary]);
  useEffect(() => { setSelected(new Set()); }, [query, sort, page]);

  useEffect(() => {
    const t = setTimeout(() => { setPage(1); setQuery(q.trim()); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const allSelected = links.length > 0 && links.every((l) => selected.has(l.id));
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = selected.size > 0 && !allSelected;
  }, [selected, allSelected]);

  const reloadAll = async () => { await Promise.all([load(), refreshSummary()]); };

  async function create(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    setCreating(true);
    try {
      const made = await api.createLink(url.trim(), alias.trim(), expires ? new Date(expires).toISOString() : undefined);
      setUrl(""); setAlias(""); setExpires("");
      toast.success(`Link created: ${shortLabel(made.short_url)}`);
      refreshSummary();
      if (page === 1 && sort === "created_at" && !query) await load();
      else { setSort("created_at"); setQ(""); setQuery(""); setPage(1); }
    } catch (err) {
      setFormError(explain(err, "createLink", { alias: alias.trim() }));
    } finally {
      setCreating(false);
    }
  }

  async function toggle(l: Link) {
    try {
      const updated = await api.updateLink(l.id, { is_active: !l.is_active });
      setLinks((ls) => ls.map((x) => (x.id === l.id ? updated : x)));
      toast.success(updated.is_active ? "Link switched on" : "Link switched off");
      refreshSummary();
    } catch (e) {
      toast.error(explain(e, "updateLink"));
    }
  }

  async function remove(l: Link) {
    const ok = await confirm({
      title: "Delete this link?",
      body: `${shortLabel(l.short_url)} will stop working, and its click history is deleted. This can't be undone.`,
      confirmLabel: "Delete link",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteLink(l.id);
      toast.success("Link deleted");
      await reloadAll();
    } catch (e) {
      toast.error(explain(e, "deleteLink"));
    }
  }

  async function copy(l: Link) {
    if (await copyText(l.short_url)) toast.success("Link copied");
    else toast.error("Couldn't copy the link. Select it and copy it by hand.");
  }

  // The API has no bulk endpoint, so these run one at a time and report what happened to each.
  async function bulk(label: string, run: (l: Link) => Promise<unknown>, ctx: "updateLink" | "deleteLink") {
    const targets = links.filter((l) => selected.has(l.id));
    let ok = 0;
    let firstError: unknown;
    setWorking(true);
    for (const l of targets) {
      try { await run(l); ok++; } catch (e) { firstError ??= e; }
    }
    setWorking(false);
    const failed = targets.length - ok;
    const noun = (n: number) => `${n} link${n === 1 ? "" : "s"}`;
    if (failed === 0) toast.success(`${noun(ok)} ${label}`);
    else toast.error(`${noun(ok)} ${label}, ${failed} failed. ${explain(firstError, ctx)}`);
    setSelected(new Set());
    await reloadAll();
  }

  async function bulkDelete() {
    const n = selected.size;
    const ok = await confirm({
      title: `Delete ${n} link${n === 1 ? "" : "s"}?`,
      body: "They will stop working, and their click history is deleted. This can't be undone.",
      confirmLabel: `Delete ${n} link${n === 1 ? "" : "s"}`,
      danger: true,
    });
    if (ok) await bulk("deleted", (l) => api.deleteLink(l.id), "deleteLink");
  }

  const toggleOne = (id: string) =>
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = (page - 1) * PAGE_SIZE + links.length;

  return (
    <>
      <div className="stats">
        <div className="stat"><small>Links</small><b>{summary ? fmtNum(summary.total_links) : "–"}</b></div>
        <div className="stat"><small>Active</small><b>{summary ? fmtNum(summary.active_links) : "–"}</b></div>
        <div className="stat"><small>Total clicks</small><b>{summary ? fmtNum(summary.total_clicks) : "–"}</b></div>
      </div>

      <form className="shorten" onSubmit={create}>
        <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/a/very/long/page" required aria-label="Destination URL" />
        <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="Alias (optional)" maxLength={16} aria-label="Custom alias" />
        <input type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} aria-label="Expiry (optional)" title="Expiry (optional)" />
        <button className="primary" disabled={creating}>{creating ? "Shortening…" : "Shorten"}</button>
      </form>
      {formError && <div className="banner danger" role="alert">{formError}</div>}

      <div className="toolbar">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search links" aria-label="Search links" />
        <select value={sort} onChange={(e) => { setPage(1); setSort(e.target.value); }} aria-label="Sort links">
          <option value="created_at">Newest first</option>
          <option value="click_count">Most clicks</option>
          <option value="short_code">Short code</option>
        </select>
      </div>

      {selected.size > 0 && (
        <div className="bulkbar" role="region" aria-label="Actions for selected links">
          <b>{selected.size} selected</b>
          <button disabled={working} onClick={() => bulk("switched on", (l) => api.updateLink(l.id, { is_active: true }), "updateLink")}>Switch on</button>
          <button disabled={working} onClick={() => bulk("switched off", (l) => api.updateLink(l.id, { is_active: false }), "updateLink")}>Switch off</button>
          <button className="danger-outline" disabled={working} onClick={bulkDelete}>Delete</button>
          <button className="ghost" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      {error && <div className="banner danger" role="alert">{error} <button className="linkish" onClick={load}>Try again</button></div>}

      <div className="table">
        <div className="tr th">
          <span><input ref={allBox} type="checkbox" checked={allSelected} disabled={links.length === 0} onChange={() => setSelected(allSelected ? new Set() : new Set(links.map((l) => l.id)))} aria-label="Select all links on this page" /></span>
          <span>Short link</span><span>Destination</span><span className="num">Clicks</span><span>Active</span><span />
        </div>
        {links.map((l) => (
          <div className={`tr ${selected.has(l.id) ? "picked" : ""}`} key={l.id}>
            <span><input type="checkbox" checked={selected.has(l.id)} onChange={() => toggleOne(l.id)} aria-label={`Select ${l.short_code}`} /></span>
            <span className="short">
              <a href={l.short_url} target="_blank" rel="noreferrer" title={l.short_url} aria-label={shortLabel(l.short_url)}>
                <span className="host">{shortLabel(l.short_url).slice(0, -(l.short_code.length + 1))}</span>
                <span className="alias">/{l.short_code}</span>
              </a>
              <button className="icon" onClick={() => copy(l)} aria-label={`Copy ${l.short_url}`}>Copy</button>
            </span>
            <span className="dest">
              <span className="orig" title={l.original_url}>{l.original_url}</span>
              {l.expires_at && (
                <span className={`expiry ${isExpired(l.expires_at) ? "past" : ""}`}>
                  {isExpired(l.expires_at) ? "Expired" : "Expires"} {fmtDate(l.expires_at)}
                </span>
              )}
            </span>
            <span className="num">{fmtNum(l.click_count)}</span>
            <span>
              <button className={`switch ${l.is_active ? "on" : ""}`} role="switch" aria-checked={l.is_active} aria-label={`${l.is_active ? "Switch off" : "Switch on"} ${l.short_code}`} onClick={() => toggle(l)} />
            </span>
            <span className="actions">
              <button className="icon" onClick={() => setEditing(l)}>Edit</button>
              <button className="icon" onClick={() => setQr(l)}>QR</button>
              <RouterLink to={`/links/${l.id}`} state={{ link: l }}>Analytics</RouterLink>
              <button className="icon danger-text" onClick={() => remove(l)}>Delete</button>
            </span>
          </div>
        ))}
        {!loading && links.length === 0 && !error && (
          <div className="empty">
            {query ? "No links match your search." : "Shorten your first link. Paste a URL above and it shows up here."}
          </div>
        )}
        {loading && links.length === 0 && <div className="empty">Loading…</div>}
      </div>

      <div className="pager">
        <span>{total > 0 ? `Showing ${from}–${to} of ${fmtNum(total)}` : ""}</span>
        <span>
          <span className="muted">Page {page} of {pages}</span>
          <button disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <button disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </span>
      </div>

      {editing && <EditLinkDialog link={editing} onClose={() => setEditing(null)} onSaved={(u) => setLinks((ls) => ls.map((x) => (x.id === u.id ? u : x)))} />}
      {qr && <QrDialog link={qr} onClose={() => setQr(null)} />}
    </>
  );
}
