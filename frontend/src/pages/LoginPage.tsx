import { useState, type FormEvent } from "react";
import { api } from "../api";
import { JOURNEY_URL } from "../config";
import { explain } from "../messages";
import { useAuth } from "../auth";

export default function LoginPage() {
  const { setSignedIn } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (mode === "signup") await api.register(username, email, password);
      else await api.login(email, password);
      setSignedIn(email);
    } catch (err) {
      setError(explain(err, mode === "signup" ? "signUp" : "signIn"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-box">
        <div className="logo center">Link Forge</div>
        <form className="card" onSubmit={submit}>
          <div className="seg">
            <button type="button" className={mode === "signin" ? "on" : ""} onClick={() => { setMode("signin"); setError(""); }}>
              Sign in
            </button>
            <button type="button" className={mode === "signup" ? "on" : ""} onClick={() => { setMode("signup"); setError(""); }}>
              Create account
            </button>
          </div>
          {error && <div className="banner danger" role="alert">{error}</div>}
          {mode === "signup" && (
            <label>
              Username
              <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="maya" required autoComplete="username" />
            </label>
          )}
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" required autoComplete="email" />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              minLength={mode === "signup" ? 8 : undefined}
              required
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
            />
          </label>
          <button className="primary block" disabled={busy}>
            {busy ? "Working…" : mode === "signup" ? "Create account" : "Sign in"}
          </button>
        </form>
        <p className="journey"><a href={JOURNEY_URL} target="_blank" rel="noopener noreferrer">See the journey: how Link Forge was built</a></p>
      </div>
    </div>
  );
}
