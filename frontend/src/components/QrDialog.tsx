import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Link } from "../api";
import { copyText, shortLabel } from "../util";
import { useToast } from "../toast";
import Modal from "./Modal";

export default function QrDialog({ link, onClose }: { link: Link; onClose: () => void }) {
  const toast = useToast();
  const [img, setImg] = useState("");
  const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(link.short_url);

  useEffect(() => {
    // Always black on white, whatever the page theme, or phones can't scan it.
    QRCode.toDataURL(link.short_url, { width: 320, margin: 2, color: { dark: "#000000", light: "#ffffff" } }).then(setImg);
  }, [link.short_url]);

  return (
    <Modal title="QR code" onClose={onClose}>
      <div className="stack center">
        <div className="qr">{img ? <img src={img} width={240} height={240} alt={`QR code for ${link.short_url}`} /> : <span className="muted">Making QR code…</span>}</div>
        <div className="mono small">{shortLabel(link.short_url)}</div>
        {local && (
          <div className="banner warn">
            This link uses localhost, so a phone can't open it. Set <span className="mono">BASE_URL</span> to your public address.
          </div>
        )}
        <div className="modal-actions">
          <button onClick={async () => { if (await copyText(link.short_url)) toast.success("Link copied"); }}>Copy link</button>
          {img && <a className="button primary" href={img} download={`${link.short_code}-qr.png`}>Download PNG</a>}
        </div>
      </div>
    </Modal>
  );
}
