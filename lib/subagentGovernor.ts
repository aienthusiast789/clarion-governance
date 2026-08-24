import { randomUUID } from "crypto";
import { PipelineEvent, PipelineRequest, SubagentInfo, SubagentPolicy, DEFAULT_SUBAGENT_POLICY } from "./types";
import { getEvents } from "./db";

/**
 * Enforces deterministic caps on subagent trees — depth, concurrency, and
 * cumulative budget — mirroring Anthropic's own real mechanism for this:
 * CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH, CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS,
 * and the Agent SDK's max_budget_usd option. See "Controlling subagent
 * spawning" in Anthropic's prompting guides for Opus 5 / Opus 4.8, and
 * docs/DOCUMENTATION.md for the fuller writeup.
 *
 * Why this matters here specifically: newer models delegate to subagents
 * more readily than prior ones, and delegation multiplies cost — a request
 * that looks cheap in isolation can spawn a tree that is not. Token/cost
 * tracking per single request (what the rest of this app already does)
 * doesn't catch that; this module tracks cost and depth across the whole
 * tree a request belongs to, not just the request itself.
 */

export interface SubagentResolution {
  info: SubagentInfo;
  allowed: boolean;
}

/**
 * Resolves a request's place in its subagent tree and checks it against
 * policy, BEFORE any model call happens — same "block before spending
 * tokens" principle as the clarity check.
 */
export async function resolveSubagentContext(body: PipelineRequest, clientId: string): Promise<SubagentResolution> {
  const policy: SubagentPolicy = { ...DEFAULT_SUBAGENT_POLICY, ...(body.subagentPolicy || {}) };

  // Root request — starts a new tree. Always allowed (depth 0 can't exceed a cap).
  if (!body.parentRequestId) {
    return {
      info: {
        rootRequestId: randomUUID(),
        depth: 0,
        treeSpendSoFarUsd: 0,
        concurrentSiblingCount: 0,
        policy,
        blocked: false,
      },
      allowed: true,
    };
  }

  // Spawned request — look up the parent to inherit its tree root and depth.
  const events = await getEvents(clientId);
  const parent = events.find((e) => e.id === body.parentRequestId);

  if (!parent || !parent.subagent) {
    // Parent not found (bad id, or parent wasn't itself part of a tracked
    // tree) — fail closed rather than silently treating it as a new root,
    // since that would let a spoofed parentRequestId bypass tree limits.
    return {
      info: {
        rootRequestId: body.parentRequestId,
        depth: 1,
        treeSpendSoFarUsd: 0,
        concurrentSiblingCount: 0,
        policy,
        blocked: true,
        blockReason: `parentRequestId "${body.parentRequestId}" was not found in this client's event history — cannot verify tree depth or budget, so the spawn is blocked rather than assumed safe.`,
      },
      allowed: false,
    };
  }

  const rootRequestId = parent.subagent.rootRequestId;
  const depth = parent.subagent.depth + 1;
  const treePolicy = parent.subagent.policy; // the root's policy governs the whole tree, not each child's own request

  const treeEvents = events.filter((e) => e.subagent?.rootRequestId === rootRequestId);
  const treeSpendSoFarUsd = treeEvents.reduce((sum, e) => sum + e.costUsd, 0);

  // Approximate "concurrent" as siblings logged within the last 10 seconds
  // under the same root — a single-process approximation of what a real
  // concurrency tracker would do with live request state.
  const now = Date.now();
  const concurrentSiblingCount = treeEvents.filter(
    (e) => now - new Date(e.timestamp).getTime() < 10_000
  ).length;

  if (depth > treePolicy.maxDepth) {
    return {
      info: { rootRequestId, depth, treeSpendSoFarUsd, concurrentSiblingCount, policy: treePolicy, blocked: true, blockReason: `Spawn depth ${depth} exceeds this tree's cap of ${treePolicy.maxDepth}.` },
      allowed: false,
    };
  }
  if (treeSpendSoFarUsd >= treePolicy.maxTreeBudgetUsd) {
    return {
      info: { rootRequestId, depth, treeSpendSoFarUsd, concurrentSiblingCount, policy: treePolicy, blocked: true, blockReason: `Tree has already spent $${treeSpendSoFarUsd.toFixed(4)}, at or above the $${treePolicy.maxTreeBudgetUsd.toFixed(2)} cap for this root request.` },
      allowed: false,
    };
  }
  if (concurrentSiblingCount >= treePolicy.maxConcurrent) {
    return {
      info: { rootRequestId, depth, treeSpendSoFarUsd, concurrentSiblingCount, policy: treePolicy, blocked: true, blockReason: `${concurrentSiblingCount} sibling requests in this tree in the last 10s, at or above the concurrency cap of ${treePolicy.maxConcurrent}.` },
      allowed: false,
    };
  }

  return {
    info: { rootRequestId, depth, treeSpendSoFarUsd, concurrentSiblingCount, policy: treePolicy, blocked: false },
    allowed: true,
  };
}

/** Aggregate stats for a subagent tree, for the dashboard. */
export async function getTreeStats(clientId: string, rootRequestId: string) {
  const allEvents = await getEvents(clientId);
  const events = allEvents.filter((e) => e.subagent?.rootRequestId === rootRequestId);
  return {
    requestCount: events.length,
    totalCostUsd: events.reduce((s, e) => s + e.costUsd, 0),
    maxDepthReached: Math.max(0, ...events.map((e) => e.subagent?.depth ?? 0)),
  };
}
