import { safeParse } from "valibot";
import { describe, expect, it } from "vitest";
import { StartFlowResponseSchema } from "./schemas";

describe("flowQueue", () => {
  it("accepts queued starts with their durable trace ID", () => {
    const result = safeParse(StartFlowResponseSchema, {
      flow_id: "flow-1",
      trace_id: "job-1",
      status: "queued",
      node_map: {},
    });

    expect(result).toMatchObject({
      success: true,
      output: { flow_id: "flow-1", trace_id: "job-1", status: "queued" },
    });
  });

  it("rejects queued starts without a trace ID", () => {
    const result = safeParse(StartFlowResponseSchema, {
      flow_id: "flow-1",
      status: "queued",
      node_map: {},
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        path: [expect.objectContaining({ key: "trace_id" })],
      }),
    );
  });
});
