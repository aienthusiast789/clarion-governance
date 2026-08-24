export function StatCard({
  label,
  value,
  sublabel,
  accent,
}: {
  label: string;
  value: string;
  sublabel?: string;
  accent?: "signal" | "warn" | "risk" | "safe";
}) {
  const accentColor =
    accent === "warn"
      ? "text-warn"
      : accent === "risk"
      ? "text-risk"
      : accent === "safe"
      ? "text-safe"
      : "text-signal";

  return (
    <div className="border border-line rounded-lg bg-surface p-4">
      <p className="font-mono text-xs text-ink-faint uppercase tracking-widest mb-2">{label}</p>
      <p className={`font-mono text-2xl font-medium ${accentColor}`}>{value}</p>
      {sublabel && <p className="text-ink-dim text-xs mt-1">{sublabel}</p>}
    </div>
  );
}
