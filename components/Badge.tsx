export function Badge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "risk" | "warn" | "safe" | "info";
}) {
  const toneClasses: Record<string, string> = {
    neutral: "bg-elevated text-ink-dim border-line-strong",
    risk: "bg-risk/10 text-risk border-risk/30",
    warn: "bg-warn/10 text-warn border-warn/30",
    safe: "bg-safe/10 text-safe border-safe/30",
    info: "bg-info/10 text-info border-info/30",
  };
  return (
    <span
      className={`inline-flex items-center font-mono text-[11px] px-1.5 py-0.5 rounded border ${toneClasses[tone]}`}
    >
      {children}
    </span>
  );
}

export function tierTone(tier: string): "safe" | "info" | "warn" {
  if (tier === "haiku") return "safe";
  if (tier === "sonnet") return "info";
  return "warn";
}
