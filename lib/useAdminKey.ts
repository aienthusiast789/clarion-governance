"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "clarion_admin_key";

/**
 * Every admin-gated route (settings/keys, policies, tools, approvals,
 * governance-events) already correctly checks x-admin-key server-side —
 * confirmed via lib/adminAuth.ts's isAdminAuthorized(), used consistently
 * across all of them. The actual gap this closes is that no page's
 * frontend had any way to enter or send that header at all, so even a
 * legitimate admin with the real key couldn't use these pages once
 * ADMIN_KEY was configured — this is a UI gap, not a backend one.
 *
 * sessionStorage, not localStorage: cleared when the tab closes, more
 * appropriate for a semi-sensitive credential than something that
 * persists indefinitely on the machine.
 */
export function useAdminKey() {
  const [adminKey, setAdminKeyState] = useState("");

  useEffect(() => {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored) setAdminKeyState(stored);
  }, []);

  function setAdminKey(value: string) {
    setAdminKeyState(value);
    if (value) {
      sessionStorage.setItem(STORAGE_KEY, value);
    } else {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  }

  /** Convenience for fetch() calls — spread this into headers. */
  const adminHeaders: Record<string, string> = adminKey ? { "x-admin-key": adminKey } : {};

  return { adminKey, setAdminKey, adminHeaders };
}
