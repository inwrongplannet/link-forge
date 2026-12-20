import { Link, Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth";
import { JOURNEY_URL } from "./config";
import LoginPage from "./pages/LoginPage";
import LinksPage from "./pages/LinksPage";
import LinkDetailPage from "./pages/LinkDetailPage";

function Shell({ children }: { children: React.ReactNode }) {
  const { email, signOut } = useAuth();
  return (
    <>
      <header className="top">
        <Link to="/" className="logo">
          Link Forge
        </Link>
        <div className="who">
          <a href={JOURNEY_URL} target="_blank" rel="noopener noreferrer">See the journey</a>
          {email && <span>{email}</span>}
          <button className="ghost" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main className="page">{children}</main>
    </>
  );
}

export default function App() {
  const { signedIn } = useAuth();
  if (!signedIn) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<LinksPage />} />
        <Route path="/links/:id" element={<LinkDetailPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
