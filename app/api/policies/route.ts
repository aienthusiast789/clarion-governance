import { NextRequest, NextResponse } from "next/server";
import { createPolicyVersion, getRulesForPolicy, listAllPolicyVersions } from "@/lib/policies";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";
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
  const access = await authorize(req, "policies:read");
  if (!access.ok) return access.response;
  const versions = await listAllPolicyVersions();
  // Rules are included so the UI and the governance report can say what each policy actually does.
  const policies = await Promise.all(
    versions.map(async (p) => ({ ...p, rules: await getRulesForPolicy(p.policyId, p.version) }))
  );
  return NextResponse.json({ policies });
}

export async function POST(req: NextRequest) {
  const access = await authorize(req, "policies:write");
  if (!access.ok) return access.response;
  const actor = access.actor;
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
    // Authorship comes from the session, never from the request body, so a
    // policy can't be attributed to someone who didn't write it. The legacy
    // admin key has no identity, so it may still name an author.
    createdBy: actor.type === "user" ? actor.label : body.createdBy ?? actor.label,
    rules: body.rules,
  });
  await recordAudit({
    clientId: actor.clientId,
    actorType: actor.type,
    actorId: actor.label,
    actorRole: actor.role,
    action: "policy.create_version",
    targetType: "policy",
    targetId: String(body.policyId),
    details: { name: body.name, ruleCount: body.rules.length, scope: body.scope ?? "global" },
  });
  return NextResponse.json(result);
}
