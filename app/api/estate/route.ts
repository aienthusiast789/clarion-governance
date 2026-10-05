import { NextRequest, NextResponse } from "next/server";
import { authorize } from "@/lib/access";
import { can } from "@/lib/rbac";
import { getEstate } from "@/lib/estate";

/** Aggregate AI usage across every tool. Per-person detail is shown only to roles that may see individuals. */
export async function GET(req: NextRequest) {
  const access = await authorize(req, "dashboard:view");
  if (!access.ok) return access.response;
  const { actor } = access;
  if (!actor.clientId) return NextResponse.json({ error: "Sign in as an organization user." }, { status: 400 });
  const estate = await getEstate(actor.clientId, can(actor.role, "events:read_content"));
  return NextResponse.json({ estate });
}
