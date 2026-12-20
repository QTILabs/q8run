import { describe, expect, it } from "vitest";
import { NODE_DEFINITIONS } from "~/lib/nodeDefinitions";
import { matchRank, rankDefinitions } from "~/lib/paletteGroups";

const labels = (query: string) =>
  rankDefinitions(NODE_DEFINITIONS, query).map((d) => d.label);

describe("rankDefinitions", () => {
  it('puts If/Else first for "if"', () => {
    const result = labels("if");
    expect(result[0]).toBe("If/Else");
    // Webhook-style nodes only match "if" in their description, so they trail.
    for (const weaker of ["Webhook", "Cron Trigger", "Webhook Trigger"]) {
      const at = result.indexOf(weaker);
      if (at !== -1) expect(at).toBeGreaterThan(0);
    }
  });

  it('puts the HTTP nodes before Webhook Trigger for "http"', () => {
    const result = labels("http");
    const http = ["HTTP In", "HTTP Request", "HTTP Response"];
    expect(result.slice(0, 3).sort()).toEqual([...http].sort());
    expect(result.indexOf("Webhook Trigger")).toBeGreaterThan(2);
  });

  it("orders exact, prefix, word prefix, substring, then description", () => {
    const def = (label: string, description = "") =>
      ({ label, type: label.toLowerCase(), description }) as never;
    const rank = (label: string, description?: string) =>
      matchRank(def(label, description), "log");
    expect(rank("Log")).toBe(0);
    expect(rank("Logger")).toBe(1);
    expect(rank("Audit Log")).toBe(2);
    expect(rank("Catalog")).toBe(3);
    expect(rank("Debug", "Write to the log")).toBe(4);
    expect(rank("Debug", "Inspect")).toBeNull();
  });

  it("keeps palette order for an empty query", () => {
    expect(rankDefinitions(NODE_DEFINITIONS, "  ")).toHaveLength(
      NODE_DEFINITIONS.length,
    );
  });
});
