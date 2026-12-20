import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import Modal from "./components/Modal";

interface Options { title: string; body: string; confirmLabel: string; danger?: boolean }
type Confirm = (o: Options) => Promise<boolean>;

const Ctx = createContext<Confirm>(null!);
export const useConfirm = () => useContext(Ctx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<Options | null>(null);
  const resolver = useRef<(ok: boolean) => void>(() => {});

  const confirm = useCallback<Confirm>((o) => new Promise((resolve) => {
    resolver.current = resolve;
    setOpts(o);
  }), []);

  const finish = (ok: boolean) => {
    resolver.current(ok); // a second call does nothing, so Escape after a click is harmless
    resolver.current = () => {};
    setOpts(null);
  };

  return (
    <Ctx.Provider value={confirm}>
      {children}
      {opts && (
        <Modal title={opts.title} onClose={() => finish(false)}>
          <p className="muted">{opts.body}</p>
          <div className="modal-actions">
            <button onClick={() => finish(false)}>Cancel</button>
            <button className={opts.danger ? "danger" : "primary"} onClick={() => finish(true)} autoFocus>{opts.confirmLabel}</button>
          </div>
        </Modal>
      )}
    </Ctx.Provider>
  );
}
