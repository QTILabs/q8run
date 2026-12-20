import { describe, expect, it } from "vitest";
import { formatDuration, nodeStatusFromLog, parseNodeLogs } from "./runLog";

describe("parseNodeLogs", () => {
  it("returns the nodes and connections the recorder stored", () => {
    const logs = parseNodeLogs({
      version: 1,
      partial: false,
      nodes: {
        a: { status: "completed", duration_us: 1200, output: { ok: 1 } },
      },
      edges: { "a>b": 2 },
    });
    expect(logs?.nodes?.a?.duration_us).toBe(1200);
    expect(logs?.edges?.["a>b"]).toBe(2);
  });

  it("treats runs recorded before the log existed as having none", () => {
    expect(parseNodeLogs({})).toBeNull();
    expect(parseNodeLogs(null)).toBeNull();
    expect(parseNodeLogs(undefined)).toBeNull();
    expect(parseNodeLogs("nope")).toBeNull();
    expect(parseNodeLogs({ nodes: { a: { status: 3 } } })).toBeNull();
  });
});

describe("nodeStatusFromLog", () => {
  it("maps engine outcomes to canvas badges", () => {
    expect(nodeStatusFromLog("completed")).toBe("success");
    expect(nodeStatusFromLog("error")).toBe("error");
    expect(nodeStatusFromLog("skipped")).toBe("disabled");
    expect(nodeStatusFromLog("waiting_external")).toBe("waiting_external");
    expect(nodeStatusFromLog("something-new")).toBe("idle");
  });
});

describe("formatDuration", () => {
  it("picks the unit by magnitude", () => {
    expect(formatDuration(undefined)).toBe("");
    expect(formatDuration(850)).toBe("850 µs");
    expect(formatDuration(1200)).toBe("1.2 ms");
    expect(formatDuration(45_000)).toBe("45 ms");
    expect(formatDuration(1_400_000)).toBe("1.4 s");
    expect(formatDuration(42_000_000)).toBe("42 s");
  });
});
