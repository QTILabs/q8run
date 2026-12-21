import { describe, expect, it } from "vitest";
import { MOCK_EVALUATORS, generateSampleInput } from "./nodeTestMock";

describe("function mock", () => {
  const run = MOCK_EVALUATORS.function;
  if (!run) throw new Error("function mock missing");

  it("resolves the template like the server and names a path that is not there", () => {
    const input = generateSampleInput("function", {}, false);
    const result = run(input as Record<string, unknown>, {
      template: '{"greeting":"Hello {body.name}","x":"{body.nmae}"}',
    });
    expect(result.output).toEqual({ greeting: "Hello Pool", x: null });
    expect(result.error).toBe("Not in input: body.nmae");
  });

  it("passes the input through without a template", () => {
    expect(run({ a: 1 }, {}).output).toEqual({ a: 1 });
  });
});
