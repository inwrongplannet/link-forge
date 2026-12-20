import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

interface Toast { id: number; kind: "success" | "error"; text: string }
interface ToastApi { success: (text: string) => void; error: (text: string) => void }

const Ctx = createContext<ToastApi>(null!);
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((kind: Toast["kind"], text: string) => {
    const id = next.current++;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => dismiss(id), kind === "error" ? 7000 : 3500);
  }, [dismiss]);

  const api = useRef<ToastApi>({ success: (t) => push("success", t), error: (t) => push("error", t) });

  return (
    <Ctx.Provider value={api.current}>
      {children}
      <div className="toasts" aria-label="Notifications">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === "error" ? "alert" : "status"}>
            <span>{t.text}</span>
            <button className="icon" onClick={() => dismiss(t.id)} aria-label="Dismiss">&times;</button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
