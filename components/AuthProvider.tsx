"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Role } from "@/lib/rbac";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  clientId: string | null;
}

interface AuthState {
  user: AuthUser | null;
  permissions: string[];
  /** True when this deployment sets REQUIRE_LOGIN — every page except /login needs a session. */
  requireLogin: boolean;
  demoMode: boolean;
  sso: { enabled: boolean; label?: string };
  loading: boolean;
  /** Whether the signed-in user's role grants a permission. False when signed out. */
  can: (permission: string) => boolean;
  /**
   * Whether to show something gated by a permission. Same as can() when
   * signed in; when signed out it shows everything unless login is
   * required, which keeps a fresh local checkout working with no setup.
   */
  allows: (permission: string) => boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [requireLogin, setRequireLogin] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [sso, setSso] = useState<{ enabled: boolean; label?: string }>({ enabled: false });
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      setRequireLogin(Boolean(data.requireLogin));
      setDemoMode(Boolean(data.demoMode));
      setSso(data.sso?.enabled ? { enabled: true, label: data.sso.label } : { enabled: false });
      if (res.ok && data.user) {
        setUser(data.user);
        setPermissions(data.permissions ?? []);
      } else {
        setUser(null);
        setPermissions([]);
      }
    } catch {
      setUser(null);
      setPermissions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
    setPermissions([]);
    router.replace("/login");
  }, [router]);

  const onLoginPage = pathname === "/login";

  // Send signed-out visitors to the login page when this deployment requires it.
  useEffect(() => {
    if (!loading && requireLogin && !user && !onLoginPage) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [loading, requireLogin, user, onLoginPage, pathname, router]);

  const value: AuthState = {
    user,
    permissions,
    requireLogin,
    demoMode,
    sso,
    loading,
    can: (permission) => permissions.includes(permission),
    allows: (permission) => (user ? permissions.includes(permission) : !requireLogin),
    refresh,
    logout,
  };

  // Don't flash protected pages (and fire their data requests) before we
  // know whether this visitor is signed in.
  if (!onLoginPage && (loading || (requireLogin && !user))) {
    return (
      <AuthContext.Provider value={value}>
        <div className="max-w-6xl mx-auto px-6 py-10 text-ink-dim text-sm">Loading…</div>
      </AuthContext.Provider>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
