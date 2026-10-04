"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Badge } from "@/components/Badge";

interface DemoAccount {
  email: string;
  name: string;
  role: string;
  blurb: string;
}

const ROLE_TONE: Record<string, "warn" | "safe" | "info" | "neutral"> = {
  admin: "warn",
  approver: "safe",
  auditor: "info",
  viewer: "neutral",
};

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, refresh, demoMode, sso, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);

  const next = params.get("next");
  const urlError = params.get("error");
  const urlErrorText =
    urlError === "sso_denied"
      ? "Sign-in was cancelled at your identity provider."
      : urlError === "sso_unavailable"
      ? "Single sign-on is temporarily unavailable. Please try again."
      : urlError
      ? "We couldn't sign you in with single sign-on. If you should have access, ask an administrator."
      : null;
  const destination = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  useEffect(() => {
    if (!loading && user) router.replace(destination);
  }, [loading, user, router, destination]);

  useEffect(() => {
    if (!demoMode) return;
    fetch("/api/demo/accounts")
      .then((r) => (r.ok ? r.json() : { accounts: [] }))
      .then((d) => setDemoAccounts(d.accounts ?? []))
      .catch(() => {});
  }, [demoMode]);

  async function signIn(url: string, body: Record<string, string>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Sign-in failed");
        return;
      }
      await refresh();
      router.replace(destination);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-md mx-auto px-6 py-16">
      <h1 className="text-ink text-xl font-medium mb-1">Sign in to Clarion</h1>
      <p className="text-ink-dim text-sm mb-8">
        Every action in Clarion is tied to a named person and a role, and recorded in an audit log that can&apos;t be
        quietly edited.
      </p>

      {urlErrorText && (
        <p role="alert" className="text-risk text-sm mb-4">
          {urlErrorText}
        </p>
      )}

      {sso.enabled && (
        <div className="mb-4">
          <a
            href={`/api/auth/sso/start?next=${encodeURIComponent(destination)}`}
            className="block w-full text-center bg-elevated hover:bg-surface border border-line-strong text-ink font-medium rounded px-4 py-2 text-sm transition-colors"
          >
            {sso.label ?? "Sign in with SSO"}
          </a>
          <p className="text-ink-faint text-xs text-center my-3">or use email and password</p>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          signIn("/api/auth/login", { email, password });
        }}
        className="border border-line rounded-lg bg-surface p-6 space-y-4"
      >
        <div>
          <label htmlFor="email" className="block text-xs font-mono text-ink-faint uppercase tracking-wide mb-1">
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink"
          />
        </div>
        <div>
          <label htmlFor="password" className="block text-xs font-mono text-ink-faint uppercase tracking-wide mb-1">
            Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink"
          />
        </div>
        {error && (
          <p role="alert" className="text-risk text-sm">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="w-full bg-signal hover:bg-signal-bright disabled:opacity-50 text-[#1A1305] font-medium rounded px-4 py-2 text-sm transition-colors"
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>

      {demoAccounts.length > 0 && (
        <div className="mt-8">
          <p className="text-xs font-mono text-ink-faint uppercase tracking-wide mb-1">Demo accounts</p>
          <p className="text-ink-dim text-sm mb-3">
            This is a demo with synthetic data. Pick a role to see what each person can and can&apos;t do.
          </p>
          <div className="space-y-2">
            {demoAccounts.map((a) => (
              <button
                key={a.email}
                type="button"
                disabled={busy}
                onClick={() => signIn("/api/demo/login", { email: a.email })}
                className="w-full text-left border border-line rounded-lg bg-surface hover:border-signal-dim disabled:opacity-50 p-3 transition-colors"
              >
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="text-ink text-sm font-medium">{a.name}</span>
                  <Badge tone={ROLE_TONE[a.role] ?? "neutral"}>{a.role}</Badge>
                </div>
                <p className="text-ink-dim text-xs">{a.blurb}</p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="max-w-md mx-auto px-6 py-16 text-ink-dim text-sm">Loading…</div>}>
      <LoginForm />
    </Suspense>
  );
}
