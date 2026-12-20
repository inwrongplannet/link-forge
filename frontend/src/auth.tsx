import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { setSignedOutHandler, tokens } from "./api";

interface AuthState {
  signedIn: boolean;
  email: string;
  setSignedIn: (email: string) => void;
  signOut: () => void;
}

const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [signedIn, setIn] = useState(() => !!tokens.access);
  const [email, setEmail] = useState(() => localStorage.getItem("lf.email") ?? "");

  const signOut = () => {
    tokens.clear();
    localStorage.removeItem("lf.email");
    setIn(false);
    setEmail("");
  };

  useEffect(() => { setSignedOutHandler(signOut); }, []);

  const setSignedIn = (e: string) => {
    localStorage.setItem("lf.email", e);
    setEmail(e);
    setIn(true);
  };

  return <Ctx.Provider value={{ signedIn, email, setSignedIn, signOut }}>{children}</Ctx.Provider>;
}
