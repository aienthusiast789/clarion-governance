import { NextRequest, NextResponse } from "next/server";
import { generateApiKey, listApiKeys } from "@/lib/apiKeys";
import { isAdminAuthorized } from "@/lib/adminAuth";

/** GET: list keys (masked — prefix only, never the full key or anything the hash could be reversed from). */
export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const keys = (await listApiKeys()).map(({ keyHash: _keyHash, ...safe }) => safe);
  return NextResponse.json({ keys });
}

/** POST: generate a new key. Returns the raw key exactly once — the caller must show it now, it's never retrievable again. */
export async function POST(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json();
  if (!body.clientId || typeof body.clientId !== "string") {
    return NextResponse.json({ error: "clientId is required" }, { status: 400 });
  }
  const label = typeof body.label === "string" && body.label ? body.label : "Unlabeled key";
  const { rawKey, record } = await generateApiKey(body.clientId, label);
  // Never return keyHash, even though it's one-way — no reason to expose
  // it, and doing so invites someone to (wrongly) treat it as a secret to protect
  // rather than the raw key, which is the thing that actually needs protecting.
  const { keyHash: _keyHash, ...safeRecord } = record;
  return NextResponse.json({ rawKey, record: safeRecord });
}
