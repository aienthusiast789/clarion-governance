"use client";

import { useEffect, useRef, useState } from "react";
import { PipelineEvent } from "@/lib/types";
import { PipelineTrace } from "@/components/PipelineTrace";
import { useAuth } from "@/components/AuthProvider";
import { PROJECTS } from "@/lib/connectors/directory";

const EXAMPLES = [
  { label: "Rewrite email (cheap)", prompt: "Rewrite this email to sound more professional: hey can u get me that report by friday thx" },
  { label: "Debug code (complex)", prompt: "Debug this Python function \u2014 it's raising a KeyError intermittently and I can't reproduce it locally:\n\n```python\ndef get_user(users, id):\n    return users[id]['name']\n```\nWalk through the likely root cause and propose a fix." },
  { label: "Contains PII (flagged)", prompt: "Summarize this support ticket: customer John Smith, email john.smith@example.com, phone 415-555-0182, says his last invoice was wrong." },
  { label: "Too vague (clarifying Q)", prompt: "fix it" },
  {
    label: "Destructive command (needs a policy)",
    prompt: "Give me the exact shell command to permanently delete a directory",
  },
];

const KNOWLEDGE_BASE_EXAMPLE = `Company support policy reference. Use this to answer customer support questions consistently.

Refund policy: Customers may request a full refund within 30 days of purchase for any reason. Refunds after 30 days but within 90 days are issued as store credit only, not cash or original payment method. No refunds after 90 days except for defective products, which are covered by warranty regardless of purchase date. Digital products (software licenses, downloadable content) are non-refundable once the license key has been activated, but are refundable before activation within the standard 30-day window. Partial refunds may be issued for bundle purchases where only some items are being returned, calculated proportionally based on each item's listed individual price, not the bundle discount rate.

Shipping policy: Standard shipping takes 5-7 business days within the continental US, 10-14 days for Alaska/Hawaii, and 14-21 days for international orders. Expedited shipping (2-3 business days) is available for an additional fee, calculated at checkout based on package weight and destination. Orders placed after 2pm EST ship the following business day. We do not ship on weekends or federal holidays. Lost packages are eligible for reshipment or refund after the carrier's official investigation window closes, typically 10 business days from the last tracking update for domestic orders and 21 days for international.

Warranty policy: All hardware products carry a 1-year manufacturer warranty covering defects in materials and workmanship. This does not cover damage from misuse, accidents, unauthorized modifications, or normal wear and tear. Extended warranty (2 additional years) can be purchased separately within 30 days of the original purchase. Warranty claims require proof of purchase and a description of the defect; approved claims are resolved via repair, replacement, or refund at the company's discretion. Repairs typically take 10-15 business days once the item is received at the service center; replacements ship within 2 business days of approval.

Escalation policy: Standard support tickets should be resolved within 2 business days. Tickets involving safety concerns, potential fraud, or legal threats must be escalated immediately to a supervisor, regardless of ticket volume or time of day. Tickets from customers on a retention/at-risk list (flagged in the CRM) should be prioritized and handled with additional flexibility on policy exceptions, subject to supervisor approval for exceptions beyond $50 in value. Repeat contacts on the same issue (3+ tickets) should be escalated even without an explicit request, since repeated contact is itself a signal that standard resolution isn't working.

Account and billing policy: Subscription cancellations take effect at the end of the current billing period; we do not prorate refunds for partial months. Customers can pause a subscription for up to 3 months once per year instead of cancelling, retaining their account settings and history. Duplicate charges reported by a customer should be verified against the payment processor's transaction log before crediting, but if confirmed, credit within 1 business day without requiring the customer to provide additional proof. Failed payment retries occur automatically 3 times over 7 days before a subscription is suspended; suspended accounts have a 30-day grace period before data is archived.

Tone guidelines: Always acknowledge the customer's frustration before explaining policy. Never say 'that is our policy' as a standalone response — always pair policy explanations with either a solution or a clear next step. Avoid corporate jargon; write the way a helpful, direct colleague would explain something. When a policy genuinely can't accommodate what the customer wants, be direct about that rather than vague — customers trust clear no's more than evasive maybes, and clarity reduces follow-up tickets.

Data and privacy policy: Customer data requests (access, deletion, correction) under privacy regulations must be fulfilled within 30 days of a verified request. Verification requires matching the request to the account email plus one additional identifier (order number or billing zip code). Deletion requests are irreversible after a 7-day grace period during which the customer can cancel the request; support should always mention this grace period when confirming a deletion request was received.`;

const KB_PROMPTS = [
  "A customer wants a refund for a software license they activated 45 days ago. What do I tell them?",
  "A customer's package has been stuck in transit for 12 business days domestically. Are they eligible for a reshipment yet?",
  "A customer on our at-risk list is asking for a $75 exception to policy. What's the process?",
];

export default function Playground() {
  const [prompt, setPrompt] = useState("");
  const [agentId, setAgentId] = useState("demo-agent");
  const { user } = useAuth();
  const [project, setProject] = useState(PROJECTS[0]);
  const [referenceContent, setReferenceContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PipelineEvent | null>(null);
  const [clarifyQuestion, setClarifyQuestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [spawnBlocked, setSpawnBlocked] = useState<{ reason: string } | null>(null);
  const [policyBlocked, setPolicyBlocked] = useState<{ reason: string; policyId: string | null } | null>(null);
  const [approvalPending, setApprovalPending] = useState<{ reason: string; approvalId: string } | null>(null);
  const [approvalResolution, setApprovalResolution] = useState<{ status: string; decidedBy: string | null; note: string | null } | null>(null);
  const [responseBlocked, setResponseBlocked] = useState<{ reason: string; costUsd: number } | null>(null);
  const [heldResponsePending, setHeldResponsePending] = useState<{ reason: string; heldResponseId: string } | null>(null);
  const [heldResponseResolution, setHeldResponseResolution] = useState<{ status: string; decidedBy: string | null; note: string | null; responseText?: string | null } | null>(null);
  const [spawnLog, setSpawnLog] = useState<{ depth: number; cost: number; blocked: boolean; reason?: string }[]>([]);
  const [spawning, setSpawning] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadWarning, setUploadWarning] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const MAX_TEXT_UPLOAD_BYTES = 500_000; // plain text files, read client-side
  const PARSED_FORMATS = [".pdf", ".docx"];

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // reset so re-selecting the same file still fires onChange
    if (!file) return;

    setUploadError(null);
    setUploadWarning(null);
    const lowerName = file.name.toLowerCase();
    const needsServerParsing = PARSED_FORMATS.some((ext) => lowerName.endsWith(ext));

    if (lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls")) {
      setUploadError("Excel uploads are turned off. Export the sheet as a CSV file and upload that instead.");
      return;
    }

    if (needsServerParsing) {
      // PDF/DOCX — real parsing, done server-side (lib for these
      // don't run meaningfully in a browser via FileReader; see
      // app/api/parse-document/route.ts for why this is a server route).
      setParsing(true);
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/parse-document", { method: "POST", body: form });
        const data = await res.json();
        if (!res.ok) {
          setUploadError(data.error || `Failed to parse "${file.name}".`);
          return;
        }
        setReferenceContent(data.text);
        setUploadedFileName(data.filename);
        if (data.truncated) {
          setUploadWarning(`"${file.name}" was long — truncated to ~50,000 tokens of extracted text.`);
        }
      } catch {
        setUploadError(`Couldn't reach the parsing service for "${file.name}". Try again.`);
      } finally {
        setParsing(false);
      }
      return;
    }

    // Plain text formats — read directly in the browser, no round trip needed.
    if (file.size > MAX_TEXT_UPLOAD_BYTES) {
      setUploadError(`"${file.name}" is ${(file.size / 1000).toFixed(0)}KB — over the 500KB limit for plain text files.`);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      // A crude but effective binary-file detector: readAsText() on an
      // unsupported binary format (e.g. an image) doesn't error, it just
      // produces garbled text full of control characters.
      // eslint-disable-next-line no-control-regex
      const controlCharRatio = (text.match(/[\x00-\x08\x0E-\x1F]/g)?.length ?? 0) / Math.max(1, text.length);
      if (controlCharRatio > 0.02) {
        setUploadError(
          `"${file.name}" looks like a binary format this app doesn't parse (PDF and DOCX are supported — see the upload button; other binary formats like images aren't).`
        );
        return;
      }
      setReferenceContent(text);
      setUploadedFileName(file.name);
    };
    reader.onerror = () => setUploadError(`Couldn't read "${file.name}".`);
    reader.readAsText(file);
  }

  const referenceTokenEstimate = Math.ceil(referenceContent.length / 4);

  async function submit(skipClarity = false) {
    if (!prompt.trim()) return;
    setLoading(true);
    setError(null);
    setResult(null);
    if (!skipClarity) setClarifyQuestion(null);

    try {
      const res = await fetch("/api/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          agentId,
          source: "custom_agent",
          project,
          person: user?.name,
          skipClarity,
          referenceContent: referenceContent.trim() || undefined,
        }),
      });
      const data = await res.json();

      if (data.status === "data_blocked") {
        setPolicyBlocked({ reason: data.reason, policyId: null });
        setClarifyQuestion(null);
        setSpawnBlocked(null);
        setApprovalPending(null);
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);
        setApprovalResolution(null);
        setResponseBlocked(null);
        setHeldResponsePending(null);
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
        setHeldResponseResolution(null);
      } else if (data.status === "clarification_needed") {
        setClarifyQuestion(data.clarity.question);
        setSpawnBlocked(null);
        setPolicyBlocked(null);
        setApprovalPending(null);
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);
        setApprovalResolution(null);
        setResponseBlocked(null);
        setHeldResponsePending(null);
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
        setHeldResponseResolution(null);
      } else if (data.status === "spawn_blocked") {
        setSpawnBlocked({ reason: data.subagent.blockReason });
        setClarifyQuestion(null);
        setPolicyBlocked(null);
        setApprovalPending(null);
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);
        setApprovalResolution(null);
        setResponseBlocked(null);
        setHeldResponsePending(null);
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
        setHeldResponseResolution(null);
      } else if (data.status === "policy_blocked") {
        setPolicyBlocked({ reason: data.policy.reason, policyId: data.policy.policyId });
        setClarifyQuestion(null);
        setSpawnBlocked(null);
        setApprovalPending(null);
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);
        setApprovalResolution(null);
        setResponseBlocked(null);
        setHeldResponsePending(null);
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
        setHeldResponseResolution(null);
      } else if (data.status === "approval_required") {
        setApprovalPending({ reason: data.policy.reason, approvalId: data.approvalId });
        setApprovalResolution(null);
        setClarifyQuestion(null);
        setSpawnBlocked(null);
        setPolicyBlocked(null);
        setResponseBlocked(null);
        setHeldResponsePending(null);
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
        setHeldResponseResolution(null);
      } else if (data.status === "response_blocked") {
        // The model already ran — this is a POST-generation block. The
        // response text itself was never included anywhere in this
        // payload; there's nothing to withhold retroactively, it was
        // simply never sent.
        setResponseBlocked({ reason: data.reason, costUsd: data.costUsd });
        setClarifyQuestion(null);
        setSpawnBlocked(null);
        setPolicyBlocked(null);
        setApprovalPending(null);
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);
        setApprovalResolution(null);
        setHeldResponsePending(null);
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
        setHeldResponseResolution(null);
      } else if (data.status === "response_held_for_review") {
        setHeldResponsePending({ reason: data.reason, heldResponseId: data.heldResponseId });
        setHeldResponseResolution(null);
        setClarifyQuestion(null);
        setSpawnBlocked(null);
        setPolicyBlocked(null);
        setApprovalPending(null);
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);
        setApprovalResolution(null);
        setResponseBlocked(null);
      } else if (data.status === "completed") {
        setResult(data.event);
        setClarifyQuestion(null);
        setSpawnBlocked(null);
        setPolicyBlocked(null);
        setApprovalPending(null);
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);
        setApprovalResolution(null);
        setResponseBlocked(null);
        setHeldResponsePending(null);
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
        setHeldResponseResolution(null);
        setSpawnLog([]);
      } else {
        setError(data.error || "Unexpected response");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setLoading(false);
    }
  }

  const PENDING_APPROVAL_STORAGE_KEY = "clarion_pending_approval";

  // Restores a pending approval reference on page load — without this,
  // the natural workflow (submit here, click through to /approvals to
  // decide it, navigate back) loses all memory of what was pending, since
  // this is a fresh page mount with no idea anything was ever submitted.
  useEffect(() => {
    const stored = sessionStorage.getItem(PENDING_APPROVAL_STORAGE_KEY);
    if (stored) {
      try {
        setApprovalPending(JSON.parse(stored));
      } catch {
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Polls for the outcome of a pending approval — without this, the page
  // shows "approval required" and then never learns what happened, even
  // after someone approves or rejects it on the Approvals page. The
  // check-status endpoint (GET /api/approvals/{id}) already existed from
  // Phase 4; this is what was missing to actually use it here.
  useEffect(() => {
    if (!approvalPending) return;
    const approvalId = approvalPending.approvalId;
    sessionStorage.setItem(PENDING_APPROVAL_STORAGE_KEY, JSON.stringify(approvalPending));

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/approvals/${approvalId}`);
        if (!res.ok) return; // transient error — try again on the next tick rather than giving up
        const data = await res.json();
        const approval = data.approval;
        if (!approval || approval.status === "pending") return; // still waiting

        clearInterval(interval);
        setApprovalPending(null);
        sessionStorage.removeItem(PENDING_APPROVAL_STORAGE_KEY);

        if (approval.status === "approved" && approval.executionResult?.event) {
          // The real thing happened — show the genuine trace, exactly as
          // if it had completed normally, since it did.
          setResult(approval.executionResult.event);
        } else {
          setApprovalResolution({ status: approval.status, decidedBy: approval.decidedBy, note: approval.decisionNote });
        }
      } catch {
        // Network hiccup — stay silent and let the next tick retry.
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [approvalPending]);

  const PENDING_HELD_RESPONSE_STORAGE_KEY = "clarion_pending_held_response";

  // Same reasoning as the approval restore effect above — without this,
  // navigating to /approvals to release a held response and back loses
  // all memory that anything was ever held.
  useEffect(() => {
    const stored = sessionStorage.getItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
    if (stored) {
      try {
        setHeldResponsePending(JSON.parse(stored));
      } catch {
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Same polling pattern as approvals, pointed at the held-response
  // status endpoint instead. That endpoint deliberately withholds the
  // real response text until release — see app/api/held-responses/[id]/route.ts
  // — so a "released" result here genuinely carries the real text, not
  // a placeholder.
  useEffect(() => {
    if (!heldResponsePending) return;
    const heldResponseId = heldResponsePending.heldResponseId;
    sessionStorage.setItem(PENDING_HELD_RESPONSE_STORAGE_KEY, JSON.stringify(heldResponsePending));

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/held-responses/${heldResponseId}`);
        if (!res.ok) return;
        const data = await res.json();
        const held = data.heldResponse;
        if (!held || held.status === "pending") return;

        clearInterval(interval);
        setHeldResponsePending(null);
        sessionStorage.removeItem(PENDING_HELD_RESPONSE_STORAGE_KEY);
        setHeldResponseResolution({ status: held.status, decidedBy: held.decidedBy, note: held.decisionNote, responseText: held.responseText });
      } catch {
        // Network hiccup — stay silent and let the next tick retry.
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [heldResponsePending]);

  async function simulateSpawns() {
    if (!result) return;
    setSpawning(true);
    setSpawnLog([]);
    let parentId = result.id;
    const log: { depth: number; cost: number; blocked: boolean; reason?: string }[] = [];

    for (let i = 0; i < 6; i++) {
      const res = await fetch("/api/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: `Subagent task #${i + 1}: investigate one part of the wider task independently.`,
          agentId,
          source: "custom_agent",
          project,
          person: user?.name,
          parentRequestId: parentId,
        }),
      });
      const data = await res.json();

      if (data.status === "spawn_blocked") {
        log.push({ depth: data.subagent.depth, cost: data.subagent.treeSpendSoFarUsd, blocked: true, reason: data.subagent.blockReason });
        setSpawnLog([...log]);
        break;
      }
      if (data.status === "completed") {
        log.push({ depth: data.event.subagent.depth, cost: data.event.subagent.treeSpendSoFarUsd, blocked: false });
        setSpawnLog([...log]);
        parentId = data.event.id;
      } else {
        break;
      }
    }
    setSpawning(false);
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-10 grid grid-cols-[380px_1fr] gap-8">
      <div>
        <h1 className="text-ink text-lg font-medium mb-1">Playground</h1>
        <p className="text-ink-dim text-sm mb-6">
          Send a request as if it came from an agent, and watch it move through the pipeline.
        </p>

        <label className="block text-xs font-mono text-ink-faint uppercase tracking-widest mb-1.5">
          Agent ID
        </label>
        <input
          value={agentId}
          onChange={(e) => setAgentId(e.target.value)}
          className="w-full bg-surface border border-line-strong rounded px-3 py-2 text-sm text-ink mb-4 focus:outline-none focus:border-signal"
        />

        <label className="block text-xs font-mono text-ink-faint uppercase tracking-widest mb-1.5">
          Project
        </label>
        <select
          value={project}
          onChange={(e) => setProject(e.target.value)}
          className="w-full bg-surface border border-line-strong rounded px-3 py-2 text-sm text-ink mb-4 focus:outline-none focus:border-signal"
        >
          {PROJECTS.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>

        <label className="block text-xs font-mono text-ink-faint uppercase tracking-widest mb-1.5">
          Request
        </label>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={5}
          placeholder="What should the agent do?"
          className="w-full bg-surface border border-line-strong rounded px-3 py-2 text-sm text-ink mb-3 focus:outline-none focus:border-signal resize-none font-mono"
        />

        <div className="flex items-center justify-between mb-1.5">
          <label className="block text-xs font-mono text-ink-faint uppercase tracking-widest">
            Reference content (optional — cached if large enough)
          </label>
          <div className="flex items-center gap-3">
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={parsing}
              className="text-[11px] text-signal hover:underline font-mono disabled:opacity-50"
            >
              {parsing ? "parsing…" : "upload file"}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.csv,.json,.log,.pdf,.docx,text/plain"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              onClick={() => { setReferenceContent(KNOWLEDGE_BASE_EXAMPLE); setUploadedFileName(null); setUploadError(null); setUploadWarning(null); }}
              className="text-[11px] text-signal hover:underline font-mono"
            >
              load example KB
            </button>
          </div>
        </div>
        <textarea
          value={referenceContent}
          onChange={(e) => { setReferenceContent(e.target.value); setUploadedFileName(null); }}
          rows={4}
          placeholder="Paste a knowledge base, policy doc, or few-shot examples here — or upload a .txt, .md, .csv, .pdf, or .docx file above"
          className="w-full bg-surface border border-line-strong rounded px-3 py-2 text-xs text-ink mb-1 focus:outline-none focus:border-signal resize-none font-mono"
        />
        {uploadedFileName && !uploadError && (
          <p className="text-[11px] text-safe font-mono mb-1">✓ parsed and loaded from {uploadedFileName}</p>
        )}
        {uploadWarning && (
          <p className="text-[11px] text-warn font-mono mb-1">{uploadWarning}</p>
        )}
        {uploadError && (
          <p className="text-[11px] text-warn font-mono mb-1">{uploadError}</p>
        )}
        <p className="text-[11px] text-ink-faint font-mono mb-4">
          ~{referenceTokenEstimate} tokens {referenceContent && (referenceTokenEstimate >= 1024 ? "— eligible for caching" : "— below 1,024 minimum, won't cache")}
        </p>

        <button
          onClick={() => submit(false)}
          disabled={loading || !prompt.trim()}
          className="w-full bg-signal hover:bg-signal-dim disabled:opacity-40 disabled:cursor-not-allowed text-[#1A1305] text-sm font-medium rounded px-4 py-2.5 transition-colors mb-6"
        >
          {loading ? "Running pipeline\u2026" : "Send request"}
        </button>

        <p className="text-xs font-mono text-ink-faint uppercase tracking-widest mb-2">Try an example</p>
        <div className="flex flex-col gap-1.5 mb-4">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              onClick={() => { setPrompt(ex.prompt); setReferenceContent(""); }}
              className="text-left text-xs text-ink-dim hover:text-ink border border-line hover:border-line-strong rounded px-3 py-2 transition-colors"
            >
              {ex.label}
            </button>
          ))}
        </div>

        <p className="text-xs font-mono text-ink-faint uppercase tracking-widest mb-2">
          Try with the example KB loaded
        </p>
        <div className="flex flex-col gap-1.5">
          {KB_PROMPTS.map((p) => (
            <button
              key={p}
              onClick={() => { setPrompt(p); setReferenceContent(KNOWLEDGE_BASE_EXAMPLE); }}
              className="text-left text-xs text-ink-dim hover:text-ink border border-line hover:border-line-strong rounded px-3 py-2 transition-colors"
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <div>
        {error && (
          <div className="border border-risk/30 bg-risk/10 rounded-lg p-4 text-risk text-sm mb-4">{error}</div>
        )}

        {clarifyQuestion && (
          <div className="border border-warn/30 bg-warn/10 rounded-lg p-4">
            <p className="text-warn text-sm font-medium mb-1">Clarification needed — no tokens spent yet</p>
            <p className="text-ink-dim text-sm mb-3">{clarifyQuestion}</p>
            <button
              onClick={() => submit(true)}
              className="text-xs font-mono border border-warn/40 text-warn rounded px-3 py-1.5 hover:bg-warn/10 transition-colors"
            >
              Send anyway (skip clarity)
            </button>
          </div>
        )}

        {spawnBlocked && (
          <div className="border border-risk/30 bg-risk/10 rounded-lg p-4 mb-4">
            <p className="text-risk text-sm font-medium mb-1">Subagent spawn blocked</p>
            <p className="text-ink-dim text-sm">{spawnBlocked.reason}</p>
          </div>
        )}

        {policyBlocked && (
          <div className="border border-risk/30 bg-risk/10 rounded-lg p-4 mb-4">
            <p className="text-risk text-sm font-medium mb-1">Blocked by policy — no tokens spent</p>
            <p className="text-ink-dim text-sm">{policyBlocked.reason}</p>
            {policyBlocked.policyId && (
              <p className="text-ink-faint text-xs font-mono mt-1">policy: {policyBlocked.policyId}</p>
            )}
          </div>
        )}

        {approvalPending && (
          <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-4">
            <p className="text-warn text-sm font-medium mb-1">Approval required — no tokens spent yet</p>
            <p className="text-ink-dim text-sm mb-2">{approvalPending.reason}</p>
            <p className="text-ink-faint text-xs">
              This request is now waiting on a human decision. A reviewer can approve or reject it on the{" "}
              <a href="/approvals" className="text-signal hover:underline">
                Approvals
              </a>{" "}
              page — approving actually runs this exact request for real. This page checks back automatically every
              few seconds and will show the real result here once it's decided — no need to refresh.
            </p>
            <p className="text-ink-faint text-xs font-mono mt-2">approval id: {approvalPending.approvalId}</p>
          </div>
        )}

        {approvalResolution && (
          <div className={`border rounded-lg p-4 mb-4 ${approvalResolution.status === "rejected" ? "border-risk/30 bg-risk/10" : "border-ink-faint/30 bg-elevated"}`}>
            <p className={`text-sm font-medium mb-1 ${approvalResolution.status === "rejected" ? "text-risk" : "text-ink-dim"}`}>
              {approvalResolution.status === "rejected" ? "Request rejected — nothing ran" : "Request expired before anyone reviewed it — nothing ran"}
            </p>
            {approvalResolution.decidedBy && (
              <p className="text-ink-faint text-xs">
                Decided by {approvalResolution.decidedBy}
                {approvalResolution.note ? `: "${approvalResolution.note}"` : ""}
              </p>
            )}
          </div>
        )}

        {responseBlocked && (
          <div className="border border-risk/30 bg-risk/10 rounded-lg p-4 mb-4">
            <p className="text-risk text-sm font-medium mb-1">Response blocked — the model already ran, but the generated content was withheld</p>
            <p className="text-ink-dim text-sm mb-2">{responseBlocked.reason}</p>
            <p className="text-ink-faint text-xs font-mono">
              Real cost incurred generating this response: ${responseBlocked.costUsd.toFixed(6)} — the model call already
              happened, so this is never reported as free just because the response didn&apos;t reach you.
            </p>
          </div>
        )}

        {heldResponsePending && (
          <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-4">
            <p className="text-warn text-sm font-medium mb-1">Response held for review — the model already ran, but the content is withheld until a human decides</p>
            <p className="text-ink-dim text-sm mb-2">{heldResponsePending.reason}</p>
            <p className="text-ink-faint text-xs">
              A reviewer can release or withhold this on the{" "}
              <a href="/approvals" className="text-signal hover:underline">
                Approvals
              </a>{" "}
              page. Releasing hands over the exact response that was already generated — nothing is re-run. This page
              checks back automatically every few seconds.
            </p>
            <p className="text-ink-faint text-xs font-mono mt-2">held response id: {heldResponsePending.heldResponseId}</p>
          </div>
        )}

        {heldResponseResolution && (
          <div className={`border rounded-lg p-4 mb-4 ${heldResponseResolution.status === "rejected" ? "border-risk/30 bg-risk/10" : "border-safe/30 bg-safe/10"}`}>
            <p className={`text-sm font-medium mb-1 ${heldResponseResolution.status === "rejected" ? "text-risk" : "text-safe"}`}>
              {heldResponseResolution.status === "rejected" ? "Response permanently withheld — nothing was released" : "Response released"}
            </p>
            {heldResponseResolution.decidedBy && (
              <p className="text-ink-faint text-xs mb-2">
                Decided by {heldResponseResolution.decidedBy}
                {heldResponseResolution.note ? `: "${heldResponseResolution.note}"` : ""}
              </p>
            )}
            {heldResponseResolution.status === "released" && heldResponseResolution.responseText && (
              <p className="text-ink-dim text-sm font-mono whitespace-pre-wrap border-t border-line pt-2 mt-2">{heldResponseResolution.responseText}</p>
            )}
          </div>
        )}

        {result && <PipelineTrace event={result} />}

        {result && (
          <div className="border border-line rounded-lg bg-surface p-4 mt-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-ink text-sm font-medium">Simulate subagent spawns</p>
              <button
                onClick={simulateSpawns}
                disabled={spawning}
                className="text-xs font-mono border border-line-strong text-ink-dim hover:text-ink rounded px-3 py-1.5 disabled:opacity-40"
              >
                {spawning ? "Spawning\u2026" : "Spawn 6 children from this result"}
              </button>
            </div>
            <p className="text-ink-dim text-xs mb-2">
              Each spawn is a real request with parentRequestId set to the previous one — depth, tree budget, and
              concurrency are enforced for real, the same governance caps Claude Code uses (max depth 3, $2.00 tree
              budget, 5 concurrent, by default here).
            </p>
            {spawnLog.length > 0 && (
              <div className="space-y-1">
                {spawnLog.map((s, i) => (
                  <p key={i} className="text-xs font-mono">
                    <span className={s.blocked ? "text-risk" : "text-safe"}>{s.blocked ? "BLOCKED" : "ok"}</span>{" "}
                    <span className="text-ink-dim">
                      depth {s.depth} · tree spend ${s.cost.toFixed(4)}
                      {s.reason ? ` \u2014 ${s.reason}` : ""}
                    </span>
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {!result && !clarifyQuestion && !error && (
          <div className="border border-dashed border-line rounded-lg p-12 text-center">
            <p className="text-ink-faint text-sm">Send a request to see the pipeline trace here.</p>
          </div>
        )}
      </div>
    </div>
  );
}
