import { useState, type FormEvent } from "react";
import { api, type Link } from "../api";
import { explain } from "../messages";
import { useToast } from "../toast";
import { shortLabel, toLocalInput } from "../util";
import Modal from "./Modal";

export default function EditLinkDialog({ link, onClose, onSaved }: { link: Link; onClose: () => void; onSaved: (l: Link) => void }) {
  const toast = useToast();
  const [url, setUrl] = useState(link.original_url);
  const [expires, setExpires] = useState(toLocalInput(link.expires_at));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const updated = await api.updateLink(link.id, {
        original_url: url.trim(),
        expires_at: expires ? new Date(expires).toISOString() : null,
      });
      toast.success("Link updated");
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(explain(err, "editLink"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Edit link" onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <div className="muted small">
          <span className="mono">{shortLabel(link.short_url)}</span> keeps its address. Only where it goes changes.
        </div>
        {error && <div className="banner danger" role="alert">{error}</div>}
        <label>
          Destination
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} required autoFocus />
        </label>
        <label>
          Expires
          <span className="row">
            <input type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
            <button type="button" disabled={!expires} onClick={() => setExpires("")}>No expiry</button>
          </span>
        </label>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        </div>
      </form>
    </Modal>
  );
}
