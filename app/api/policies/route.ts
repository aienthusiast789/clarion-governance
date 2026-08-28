import { NextRequest, NextResponse } from "next/server";
import { createPolicyVersion, listAllPolicyVersions } from "@/lib/policies";
import { isAdminAuthorized } from "@/lib/adminAuth";
import { CreatePolicyRuleInput } from "@/lib/policies";

/**
 * Policy management. Admin-gated the same way /api/keys is — creating or
 * changing policy is a governance-configuration action, not something any
 * authenticated client should be able to do to any other client's
 * traffic. See lib/adminAuth.ts for the same "falls open for local dev,
 * set ADMIN_KEY before deploying anywhere real" caveat that applies to
 * every admin-gated route in this project.
 */
export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const policies = await listAllPolicyVersions();
  return NextResponse.json({ policies });
}

export async function POST(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json();
  if (!body.policyId || !body.name || !Array.isArray(body.rules)) {
    return NextResponse.json({ error: "policyId, name, and rules[] are required" }, { status: 400 });
  }
  for (const rule of body.rules as CreatePolicyRuleInput[]) {
    if (!Array.isArray(rule.conditions) || !rule.decision || !rule.reason) {
      return NextResponse.json({ error: "each rule needs conditions[], decision, and reason" }, { status: 400 });
    }
    if (!["ALLOW", "BLOCK", "APPROVAL"].includes(rule.decision)) {
      return NextResponse.json({ error: `invalid rule decision "${rule.decision}" — must be ALLOW, BLOCK, or APPROVAL` }, { status: 400 });
    }
  }

  const result = await createPolicyVersion({
    policyId: body.policyId,
    name: body.name,
    scope: body.scope,
    priority: body.priority,
    defaultDeny: body.defaultDeny,
    createdBy: body.createdBy,
    rules: body.rules,
  });
  return NextResponse.json(result);
}
