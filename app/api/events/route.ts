import { NextRequest, NextResponse } from "next/server";
import { getEvents, getStats } from "@/lib/db";
import { authenticate } from "@/lib/auth";
import { authorize } from "@/lib/access";
import { can } from "@/lib/rbac";
import type { PipelineEvent } from "@/lib/types";

const HIDDEN = "[hidden — requires the auditor or admin role]";

/** Strips prompts, responses and reference content, keeping the numbers a dashboard needs. */
function redactEvent(e: PipelineEvent): PipelineEvent {
  return {
    ...e,
    originalPrompt: HIDDEN,
    optimizedPrompt: HIDDEN,
    response: HIDDEN,
    referenceContentPreview: e.referenceContentPreview ? HIDDEN : e.referenceContentPreview,
  };
}

/**
 * Dashboard-facing events endpoint. Events contain prompts and responses,
 * so this is never open:
 *  - x-api-key: that client's own events. An invalid key is a 401, never a
 *    fallthrough to other clients' data.
 *  - a logged-in user: their organization's events. Admins and auditors see
 *    prompts and responses; approvers and viewers get the same numbers with
 *    the content redacted.
 *  - the legacy x-admin-key: all clients (see lib/access.ts).
 *  - nothing: 401.
 */
export async function GET(req: NextRequest) {
  const provided = req.headers.get("x-api-key");
  let clientId: string | undefined;
  let showContent = true;

  if (provided) {
    const auth = await authenticate(req);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }
    clientId = auth.clientId;
  } else {
    const access = await authorize(req, "dashboard:view");
    if (!access.ok) return access.response;
    clientId = access.actor.clientId ?? undefined;
    showContent = can(access.actor.role, "events:read_content");
  }

  const events = await getEvents(clientId);
  const stats = await getStats(clientId);
  return NextResponse.json({ events: showContent ? events : events.map(redactEvent), stats, contentRedacted: !showContent });
}
