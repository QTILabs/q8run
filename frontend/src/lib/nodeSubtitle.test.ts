import { describe, expect, it } from "vitest";
import { nodeSubtitle } from "./nodeSubtitle";

describe("nodeSubtitle", () => {
  it("summarises an HTTP call with its method", () => {
    expect(
      nodeSubtitle("http-request", {
        method: "post",
        url: "https://api.test/x",
      }),
    ).toBe("POST https://api.test/x");
  });

  it("falls back to the node type when nothing is configured", () => {
    expect(nodeSubtitle("delay", { ms: 5 })).toBe("delay");
    expect(nodeSubtitle("delay", undefined)).toBe("delay");
  });

  it("shortens long values", () => {
    const out = nodeSubtitle("http-request", {
      url: `https://${"a".repeat(80)}`,
    });
    expect(out.length).toBeLessThanOrEqual(48);
    expect(out.endsWith("…")).toBe(true);
  });
});
