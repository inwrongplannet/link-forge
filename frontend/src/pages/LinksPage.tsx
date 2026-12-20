import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link as RouterLink } from "react-router-dom";
import { api, ApiError, type Link } from "../api";
import { copyText, fmtDate, fmtNum, isExpired } from "../util";

const PAGE_SIZE = 10;

export default function LinksPage() {
  const [links, setLinks] = useState<Link[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("created_at");
  const [copied, setCopied] = useState("");

  const [url, setUrl] = useState("");
  const [alias, setAlias] = useState("");
  const [expires, setExpires] = useState("");
  const [formError, setFormError] = useState("");
  const [creating, setCreating] = useState(false);

  const latest = useRef(0);

  const load = useCallback(async () => {
    const id = ++latest.current; // ignore responses that a newer request has overtaken
    setLoading(true);
    setError("");
    try {
      const rows = await api.listLinks({ q: query, sort_by: sort, order: sort === "short_code" ? "asc" : "desc", page, page_size: PAGE_SIZE });
      if (id !== latest.current) return;
      if (rows.length === 0 && page > 1) setPage(page - 1); // the last link on this page was deleted
      else setLinks(rows);
    } catch (e) {
      if (id === latest.current) setError(e instanceof ApiError ? e.message : "Couldn't load your links.");
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, [query, sort, page]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const t = setTimeout(() => { setPage(1); setQuery(q.trim()); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    setCreating(true);
    try {
      await api.createLink(url.trim(), alias.trim(), expires ? new Date(expires).toISOString() : undefined);
      setUrl(""); setAlias(""); setExpires("");
      if (page === 1 && sort === "created_at" && !query) await load();
      else { setSort("created_at"); setQ(""); setQuery(""); setPage(1); }
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Couldn't create the link.");
    } finally {
      setCreating(false);
    }
  }

  async function toggle(l: Link) {
    try {
      const updated = await api.setActive(l.id, !l.is_active);
      setLinks((ls) => ls.map((x) => (x.id === l.id ? updated : x)));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't update the link.");
    }
  }

  async function remove(l: Link) {
    if (!confirm(`Delete ${l.short_url}? This can't be undone.`)) return;
    try {
      await api.deleteLink(l.id);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't delete the link.");
    }
  }

  async function copy(l: Link) {
    if (await copyText(l.short_url)) {
      setCopied(l.id);
      setTimeout(() => setCopied((c) => (c === l.id ? "" : c)), 1500);
    }
  }

  return (
    <>
      <form className="shorten" onSubmit={create}>
        <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/a/very/long/page" required aria-label="Destination URL" />
        <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="Alias (optional)" maxLength={16} pattern="[A-Za-z0-9]*" title="Letters and numbers only" aria-label="Custom alias" />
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
      {error && <div className="banner danger" role="alert">{error}</div>}

      <div className="table">
        <div className="tr th">
          <span>Short link</span><span>Destination</span><span className="num">Clicks</span><span>Active</span><span />
        </div>
        {links.map((l) => (
          <div className="tr" key={l.id}>
            <span className="short">
              <a href={l.short_url} target="_blank" rel="noreferrer">{l.short_url.replace(/^https?:\/\//, "")}</a>
              <button className="icon" onClick={() => copy(l)} aria-label={`Copy ${l.short_url}`}>{copied === l.id ? "Copied" : "Copy"}</button>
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
              <button className={`switch ${l.is_active ? "on" : ""}`} role="switch" aria-checked={l.is_active} aria-label={`${l.is_active ? "Deactivate" : "Activate"} ${l.short_code}`} onClick={() => toggle(l)} />
            </span>
            <span className="actions">
              <RouterLink to={`/links/${l.id}`} state={{ link: l }}>Analytics</RouterLink>
              <button className="icon danger-text" onClick={() => remove(l)}>Delete</button>
            </span>
          </div>
        ))}
        {!loading && links.length === 0 && (
          <div className="empty">
            {query ? "No links match your search." : "Shorten your first link. Paste a URL above and it shows up here."}
          </div>
        )}
        {loading && links.length === 0 && <div className="empty">Loading…</div>}
      </div>

      <div className="pager">
        <span>{links.length > 0 ? `Page ${page}` : ""}</span>
        <span>
          <button disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <button disabled={links.length < PAGE_SIZE} onClick={() => setPage((p) => p + 1)}>Next</button>
        </span>
      </div>
    </>
  );
}
