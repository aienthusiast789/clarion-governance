import { describe, it, expect } from "vitest";
import { scanForSensitiveData } from "@/lib/dlp";

describe("scanForSensitiveData", () => {
  it("detects an email address", () => {
    const flags = scanForSensitiveData("Contact me at john.doe@example.com", "prompt");
    expect(flags).toContainEqual({ category: "email", count: 1, location: "prompt" });
  });

  it("detects an SSN", () => {
    const flags = scanForSensitiveData("SSN: 123-45-6789", "response");
    expect(flags.some((f) => f.category === "ssn")).toBe(true);
  });

  it("detects multiple categories in one string", () => {
    const flags = scanForSensitiveData("Email jane@example.com or call 415-555-0182", "prompt");
    const categories = flags.map((f) => f.category);
    expect(categories).toContain("email");
    expect(categories).toContain("phone");
  });

  it("returns an empty array for clean text", () => {
    const flags = scanForSensitiveData("This is a perfectly ordinary sentence about weather.", "prompt");
    expect(flags).toEqual([]);
  });

  it("counts multiple occurrences of the same category", () => {
    const flags = scanForSensitiveData("a@example.com and b@example.com and c@example.com", "prompt");
    const emailFlag = flags.find((f) => f.category === "email");
    expect(emailFlag?.count).toBe(3);
  });
});
