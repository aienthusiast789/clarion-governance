import { describe, it, expect } from "vitest";
import { scanForDestructiveActions } from "@/lib/actionSafety";

describe("scanForDestructiveActions", () => {
  it("detects rm -rf", () => {
    const flags = scanForDestructiveActions("Sure, run: rm -rf ./build to clean it up", "response");
    expect(flags.some((f) => f.category === "file_deletion")).toBe(true);
  });

  it("detects a force push", () => {
    const flags = scanForDestructiveActions("Then git push origin main --force to overwrite", "response");
    expect(flags.some((f) => f.category === "force_push")).toBe(true);
  });

  it("detects DROP TABLE", () => {
    const flags = scanForDestructiveActions("DROP TABLE users; to remove it", "response");
    expect(flags.some((f) => f.category === "database_drop")).toBe(true);
  });

  it("returns an empty array for a safe response", () => {
    const flags = scanForDestructiveActions("Here is a summary of the quarterly report.", "response");
    expect(flags).toEqual([]);
  });
});
