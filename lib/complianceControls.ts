/**
 * Control-by-control compliance mapping. This is the real version of what
 * the sales-demo "Mapped ✓" badges falsely implied: every entry here maps a
 * SPECIFIC, numbered requirement from a real framework to the SPECIFIC file
 * that satisfies it, with an honest status.
 *
 * Hard boundary, stated once here rather than repeated on every page: this
 * mapping documents technical control SUPPORT. It is not legal or
 * compliance advice, and it is not certification. SOC 2 Type II and ISO
 * 42001 require an accredited third-party auditor reviewing evidence over
 * months — no software can self-certify either one. What software CAN
 * honestly claim is "this control is technically supported, here's the
 * code and the live evidence" — which is what this file and the /compliance
 * page do, and nothing more. A real deployment should have this reviewed
 * by qualified compliance counsel or an auditor before being shown to a
 * customer or regulator, not treated as authoritative on its own.
 *
 * Control text is paraphrased and abbreviated for this MVP, not verbatim
 * legal text — always check the primary source framework document before
 * relying on this for anything beyond illustration.
 */

export type ControlStatus = "implemented" | "partial" | "gap" | "requires_external_audit";

export type Framework = "soc2" | "iso42001" | "eu_ai_act" | "nist_ai_rmf" | "hipaa" | "gdpr";

export interface ComplianceControl {
  id: string;
  framework: Framework;
  controlRef: string; // the actual numbered clause/section, e.g. "CC7.2"
  title: string;
  requirement: string; // paraphrased, not verbatim legal text
  status: ControlStatus;
  satisfiedBy: string; // which file/feature actually does this
  notes: string; // honest gap description when status isn't "implemented"
}

export const FRAMEWORK_LABELS: Record<Framework, string> = {
  soc2: "SOC 2",
  iso42001: "ISO 42001",
  eu_ai_act: "EU AI Act",
  nist_ai_rmf: "NIST AI RMF",
  hipaa: "HIPAA",
  gdpr: "GDPR",
};

export const COMPLIANCE_CONTROLS: ComplianceControl[] = [
  // ---- SOC 2 (AICPA Trust Services Criteria — Security) ----
  {
    id: "soc2-cc7.2",
    framework: "soc2",
    controlRef: "CC7.2",
    title: "System monitoring for anomalies",
    requirement: "The entity monitors system components for anomalies indicative of malicious acts, natural disasters, or errors.",
    status: "implemented",
    satisfiedBy: "lib/dlp.ts + lib/actionSafety.ts + lib/subagentGovernor.ts + lib/policyEngine.ts + lib/toolGovernor.ts",
    notes: "Every request is scanned for sensitive-data exposure and destructive actions, subagent trees are monitored against budget/depth policy, and — since this was first written — a real Policy Engine and Tool-Call Governance layer add configurable, condition-based risk detection (cost thresholds, destructive-action defaults, tool allowlists) on top of the original fixed checks. All logged as governance events.",
  },
  {
    id: "soc2-cc6.1",
    framework: "soc2",
    controlRef: "CC6.1",
    title: "Logical access security",
    requirement: "The entity implements logical access security measures to protect against unauthorized access.",
    status: "partial",
    satisfiedBy: "lib/auth.ts",
    notes: "API key auth scopes every request to a client. Gaps: no key rotation, no MFA, no key expiry — a flat env var, not a credential management system.",
  },
  {
    id: "soc2-cc6.3",
    framework: "soc2",
    controlRef: "CC6.3",
    title: "Least-privilege access to system functions",
    requirement: "The entity authorizes, modifies, or removes access to data, software, functions, and other protected assets based on roles or system design, applying the concept of least privilege.",
    status: "implemented",
    satisfiedBy: "lib/toolGovernor.ts, lib/tools.ts",
    notes: "Did not exist when this file was first written. Every registered tool defaults to read-only access — write, delete, external-send, and agent-creation actions all require explicit per-tool opt-in — and an agent's own tool allowlist is enforced on top of that. This is a genuine, direct match for the least-privilege language in this control, not an approximation.",
  },
  {
    id: "soc2-cc4.1",
    framework: "soc2",
    controlRef: "CC4.1",
    title: "Monitoring of controls",
    requirement: "The entity monitors the design and operating effectiveness of controls on an ongoing basis.",
    status: "implemented",
    satisfiedBy: "app/dashboard/page.tsx, lib/simulator.ts",
    notes: "Dashboard aggregates flagged events, blocked spawns, and clarity interventions in real time. Since this was first written, the Attack Simulator adds the other half of this control's actual language — not just monitoring that controls exist, but testing their operating effectiveness on demand: synthetic scenarios run against the real, currently-configured policies, comparing expected vs. actual decisions, with results and run history persisted for regression tracking.",
  },
  {
    id: "soc2-cc6.6",
    framework: "soc2",
    controlRef: "CC6.6",
    title: "Encryption of data",
    requirement: "The entity implements controls to protect data in transit and at rest.",
    status: "gap",
    satisfiedBy: "—",
    notes: "Not fully implemented. Encryption in transit is handled by the hosting provider (Render terminates TLS automatically — this is the HTTPS-by-default piece, not something this codebase configures itself). Encryption at rest for the Postgres database has not been explicitly configured or verified — it depends on the hosting provider's defaults, which haven't been audited here.",
  },
  {
    id: "soc2-report",
    framework: "soc2",
    controlRef: "SOC 2 Type II Report",
    title: "Third-party attestation",
    requirement: "An independent CPA firm audits controls over a 6–12 month observation period and issues a report.",
    status: "requires_external_audit",
    satisfiedBy: "—",
    notes: "Cannot be satisfied by software. Requires engaging an accredited auditing firm; the controls above are the evidence an auditor would review, not a substitute for the audit itself.",
  },

  // ---- ISO 42001 (AI management system) ----
  {
    id: "iso-9.1",
    framework: "iso42001",
    controlRef: "Clause 9.1",
    title: "Monitoring, measurement of AI system performance",
    requirement: "The organization monitors and measures the performance of its AI systems.",
    status: "implemented",
    satisfiedBy: "app/dashboard/page.tsx, lib/db.ts, app/governance/page.tsx, lib/traceExplorer.ts",
    notes: "Cost, token usage, flag rate, and clarity-intervention rate are measured per agent and aggregated in real time. Since this was first written, the Trace Explorer adds filterable, searchable, exportable access to every governance decision, correlated by trace across a full blocked-to-approved-to-executed chain where applicable — a materially stronger evidence surface than the dashboard aggregates alone.",
  },
  {
    id: "iso-8.2",
    framework: "iso42001",
    controlRef: "Clause 8.2 / 6.1.2",
    title: "AI risk assessment",
    requirement: "The organization performs and documents AI risk assessments for its AI systems.",
    status: "partial",
    satisfiedBy: "lib/clarity.ts, lib/actionSafety.ts",
    notes: "Ambiguity and destructive-action risks are handled in code (block-before-execute), but there's no formal, documented risk-assessment process an auditor would expect — the risk handling is implicit in the pipeline, not written up.",
  },
  {
    id: "iso-8.4",
    framework: "iso42001",
    controlRef: "Clause 8.4",
    title: "AI system impact assessment",
    requirement: "The organization assesses the impact of AI systems on individuals and society before deployment.",
    status: "gap",
    satisfiedBy: "—",
    notes: "Not implemented. This is an organizational/process requirement, not something a governance layer can generate on its own — it needs a human-run assessment workflow.",
  },
  {
    id: "iso-cert",
    framework: "iso42001",
    controlRef: "ISO 42001 Certification",
    title: "Third-party certification",
    requirement: "An accredited certification body audits the AI management system and issues certification.",
    status: "requires_external_audit",
    satisfiedBy: "—",
    notes: "Cannot be satisfied by software, same as SOC 2's report requirement.",
  },

  // ---- EU AI Act ----
  {
    id: "euai-art12",
    framework: "eu_ai_act",
    controlRef: "Article 12",
    title: "Record-keeping (automatic logging)",
    requirement: "High-risk AI systems must automatically log events while operating, enabling traceability.",
    status: "implemented",
    satisfiedBy: "lib/db.ts (PipelineEvent), lib/governanceEvents.ts, lib/schema.sql (append-only trigger)",
    notes: "Every request automatically logs timestamp, model, tokens, cost, flags, and routing decision. Since this was first written, a unified governance_events stream now correlates activity across every integration by trace ID, and a database-level trigger rejects any UPDATE or DELETE against it — verified live by attempting a direct SQL update against the running database and confirming Postgres itself refused it. This is closer to the letter of Article 12's traceability intent than the original per-integration logging alone.",
  },
  {
    id: "euai-art14",
    framework: "eu_ai_act",
    controlRef: "Article 14",
    title: "Human oversight",
    requirement: "High-risk AI systems must be designed to enable effective human oversight.",
    status: "implemented",
    satisfiedBy: "lib/approvals.ts, app/approvals/page.tsx, app/api/approvals/[approvalId]/decide/route.ts",
    notes: "Did not exist when this file was first written — at the time, this control was 'partial' and the notes said plainly that no human-in-the-loop review queue or override UI existed. That gap is now closed: a real approval queue lets a human approve or reject a flagged action, requires a named human identity for every decision, and approving genuinely resumes and executes the exact original request rather than a reconstruction. One honest caveat: this oversight only triggers for actions a configured policy specifically flags for approval — with no policies configured, nothing is held for review. Human oversight here is policy-gated, not a default, always-on behavior.",
  },
  {
    id: "euai-art9",
    framework: "eu_ai_act",
    controlRef: "Article 9",
    title: "Risk management system",
    requirement: "High-risk AI systems require a continuous, documented risk management process across the lifecycle.",
    status: "gap",
    satisfiedBy: "—",
    notes: "Same gap as ISO 42001's 8.2 — individual risk controls exist in code, but there's no documented, lifecycle-level risk management process wrapping them.",
  },
  {
    id: "euai-applicability",
    framework: "eu_ai_act",
    controlRef: "Scope note",
    title: "Applicability",
    requirement: "—",
    status: "gap",
    satisfiedBy: "—",
    notes: "Whether the EU AI Act's high-risk obligations even apply depends on how this tool is used and deployed — that determination needs legal review, not an assumption baked into a badge.",
  },

  // ---- NIST AI RMF ----
  {
    id: "nist-measure",
    framework: "nist_ai_rmf",
    controlRef: "MEASURE 2.x",
    title: "Monitor AI system risks and performance",
    requirement: "AI risks and trustworthiness characteristics are analyzed and tracked over time.",
    status: "implemented",
    satisfiedBy: "app/dashboard/page.tsx",
    notes: "Cost, flag rate, and blocked-spawn rate over time are exactly this kind of tracked measurement.",
  },
  {
    id: "nist-manage",
    framework: "nist_ai_rmf",
    controlRef: "MANAGE 4.x",
    title: "Incident response",
    requirement: "Mechanisms exist to respond to identified AI risks and incidents.",
    status: "partial",
    satisfiedBy: "components/PipelineTrace.tsx (flags surfaced), lib/approvals.ts (approval workflow)",
    notes: "Flags are surfaced in the trace and dashboard, and — since this was first written — a real approval workflow now lets a human actively intervene on a flagged action (approve, reject, with a required identity and a fail-safe expiry) rather than only observe it. Still missing: no ticketing, email, or Slack-style alerting exists — someone still has to be looking at the Approvals page for this to work; nothing pushes a notification out.",
  },
  {
    id: "nist-govern",
    framework: "nist_ai_rmf",
    controlRef: "GOVERN 1.x",
    title: "Policies and organizational accountability",
    requirement: "Documented policies and accountability structures govern AI risk management.",
    status: "partial",
    satisfiedBy: "lib/policyEngine.ts, lib/policies.ts, app/policies/page.tsx",
    notes: "Upgraded from 'gap' since this was first written — at the time, no policy mechanism existed at all, only fixed rules baked into code. A real Policy Engine now exists: configurable, versioned rules (editing creates a new version rather than overwriting history) that genuinely govern real traffic. What's still missing: this is technical policy enforcement, not the organizational accountability structure GOVERN 1.x actually asks for — who is accountable for AI risk decisions, escalation paths, and a written governance charter are still absent, and no software can generate those on its own.",
  },

  // ---- HIPAA (Security Rule) ----
  {
    id: "hipaa-312b",
    framework: "hipaa",
    controlRef: "§164.312(b)",
    title: "Audit controls",
    requirement: "Implement hardware, software, or procedural mechanisms that record and examine activity in systems containing PHI.",
    status: "implemented",
    satisfiedBy: "lib/db.ts, lib/dlp.ts",
    notes: "Every request is logged, and the DLP scanner specifically flags SSNs and other identifiers that could indicate PHI-adjacent content.",
  },
  {
    id: "hipaa-312a",
    framework: "hipaa",
    controlRef: "§164.312(a)(1)",
    title: "Access control",
    requirement: "Assign unique user identification, and implement encryption and automatic logoff where appropriate.",
    status: "partial",
    satisfiedBy: "lib/auth.ts",
    notes: "API keys give unique per-client identification. No automatic logoff concept applies to a stateless API, and no encryption-at-rest is implemented.",
  },
  {
    id: "hipaa-baa",
    framework: "hipaa",
    controlRef: "Business Associate Agreement",
    title: "BAA requirement",
    requirement: "A signed BAA is required before a vendor can process PHI on a covered entity's behalf.",
    status: "requires_external_audit",
    satisfiedBy: "—",
    notes: "A legal/contractual requirement, not a code requirement — flagged here because it's the single most common thing a real HIPAA-context customer will ask about first.",
  },

  // ---- GDPR ----
  {
    id: "gdpr-art30",
    framework: "gdpr",
    controlRef: "Article 30",
    title: "Records of processing activities",
    requirement: "Maintain a record of processing activities carried out.",
    status: "partial",
    satisfiedBy: "lib/db.ts",
    notes: "The event log records what was processed and when, which is raw material for a Records of Processing Activities (ROPA) document, but isn't a formal ROPA itself.",
  },
  {
    id: "gdpr-art32",
    framework: "gdpr",
    controlRef: "Article 32",
    title: "Security of processing",
    requirement: "Implement appropriate technical measures including pseudonymization and encryption.",
    status: "partial",
    satisfiedBy: "lib/dlp.ts (detection), lib/dlp.ts redactSensitiveData() + app/governance/page.tsx (redaction)",
    notes: "PII is detected and flagged. Since this was first written, real redaction now exists too — sensitive spans (email, phone, SSN, and other detected categories) are masked in the Trace Explorer for any viewer without admin access, verified live against real sensitive data. Still not full pseudonymization in the formal Article 32 sense (the underlying raw data is still stored, just access-gated on display), and admin-authorized viewers still see the unredacted original.",
  },
  {
    id: "gdpr-art17",
    framework: "gdpr",
    controlRef: "Article 17",
    title: "Right to erasure",
    requirement: "Provide a mechanism for data subjects to request deletion of their personal data.",
    status: "gap",
    satisfiedBy: "—",
    notes: "Still not implemented. Since this was first written, a bulk, time-based retention purge was added (lib/retention.ts) — but that deletes everything older than a configured window, with no way to target one specific data subject's records on request. That's a real, different capability, not a substitute for this control: Article 17 requires per-subject erasure on request, which still has no endpoint here.",
  },
];

export function controlsForFramework(framework: Framework): ComplianceControl[] {
  return COMPLIANCE_CONTROLS.filter((c) => c.framework === framework);
}

export interface FrameworkCoverage {
  framework: Framework;
  implemented: number;
  partial: number;
  gap: number;
  externalOnly: number;
  total: number;
  /** Illustrative self-assessment score, NOT a certification score. implemented=1, partial=0.5, gap=0, external-only excluded from the denominator since software can't affect it. */
  coveragePercent: number;
}

export function computeCoverage(framework: Framework): FrameworkCoverage {
  const controls = controlsForFramework(framework);
  const scoreable = controls.filter((c) => c.status !== "requires_external_audit");
  const implemented = controls.filter((c) => c.status === "implemented").length;
  const partial = controls.filter((c) => c.status === "partial").length;
  const gap = controls.filter((c) => c.status === "gap").length;
  const externalOnly = controls.filter((c) => c.status === "requires_external_audit").length;
  const total = controls.length;
  const coveragePercent = scoreable.length > 0 ? Math.round(((implemented + partial * 0.5) / scoreable.length) * 100) : 0;
  return { framework, implemented, partial, gap, externalOnly, total, coveragePercent };
}
