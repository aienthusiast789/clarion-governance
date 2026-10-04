import { NextResponse } from "next/server";
import { demoMode } from "@/lib/access";
import { DEMO_ACCOUNTS, demoIsSeeded, resetDemo } from "@/lib/demo";

/** Lists the one-click demo accounts. 404 unless DEMO_MODE=true. Seeds on first visit. */
export async function GET() {
  if (!demoMode()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await demoIsSeeded())) await resetDemo({ label: "system", role: "system" });
  return NextResponse.json({ accounts: DEMO_ACCOUNTS.map(({ email, name, role, blurb }) => ({ email, name, role, blurb })) });
}
