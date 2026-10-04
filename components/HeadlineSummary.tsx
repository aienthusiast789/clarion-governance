import Link from "next/link";

interface Props {
  totalRequests: number;
  totalCost: number;
  sensitiveFlagged: number;
  riskyActions: number;
  spawnsBlocked: number;
  pendingApprovals: number;
}

/**
 * The one-sentence answer to "is everything OK?" for someone who won't read
 * the charts. Wording is generated from the real numbers, never hard-coded.
 */
export function HeadlineSummary({ totalRequests, totalCost, sensitiveFlagged, riskyActions, spawnsBlocked, pendingApprovals }: Props) {
  const prevented = sensitiveFlagged + riskyActions + spawnsBlocked;
  const needsAttention = pendingApprovals > 0;
  const tone = needsAttention ? "border-warn/40 bg-warn/10" : "border-safe/30 bg-safe/10";

  return (
    <div className={`border rounded-lg p-5 mb-6 ${tone}`} role="status">
      <p className="text-ink text-base font-medium mb-1">
        {needsAttention
          ? `${pendingApprovals} action${pendingApprovals === 1 ? " is" : "s are"} waiting for a human decision.`
          : "Everything is under control. Nothing is waiting on a decision."}
      </p>
      <p className="text-ink-dim text-sm">
        Across {totalRequests.toLocaleString()} AI requests costing ${totalCost.toFixed(2)}, Clarion detected{" "}
        <span className="text-ink">{prevented}</span> risk{prevented === 1 ? "" : "s"}:{" "}
        {sensitiveFlagged} with sensitive data, {riskyActions} risky action{riskyActions === 1 ? "" : "s"}, and{" "}
        {spawnsBlocked} runaway agent spawn{spawnsBlocked === 1 ? "" : "s"} stopped.
        {needsAttention && (
          <>
            {" "}
            <Link href="/approvals" className="text-signal hover:text-signal-bright underline">
              Review now
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
