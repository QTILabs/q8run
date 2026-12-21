import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  extractPaths,
  pickUpstreamSample,
  resolveFunctionTemplate,
  resolveTemplate,
} from "./templatePaths";
import { uuidV5 } from "./uuidV5";

const hook = {
  method: "POST",
  headers: { "content-type": "application/json", "x.dotted": "1" },
  body: { name: "Ada", rows: [{ id: 7 }, { id: 8 }], "a.b": 1 },
};

describe("extractPaths", () => {
  const paths = extractPaths(hook).map((p) => p.path);
  it("lists nested and hyphenated paths", () => {
    expect(paths).toContain("body.name");
    expect(paths).toContain("headers.content-type");
    expect(paths).toContain("body.rows");
    expect(paths).toContain("body.rows.0.id");
  });
  it("lists only the first array item and skips keys a placeholder cannot reach", () => {
    expect(paths).not.toContain("body.rows.1.id");
    expect(paths).not.toContain("headers.x.dotted");
    expect(paths).not.toContain("body.a.b");
  });
  it("marks strings the server cut short", () => {
    const [p] = extractPaths({ bio: "abc..." });
    expect(p?.truncated).toBe(true);
  });
});

describe("resolveTemplate matches the server", () => {
  const cases = JSON.parse(
    readFileSync(
      new URL(
        "../../../crates/q8run-core/src/nodes/testdata/function_template_cases.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as { name: string; template: unknown; input: unknown; output: unknown }[];
  for (const c of cases) {
    it(c.name, () => {
      expect(resolveTemplate(c.template, c.input)).toEqual(c.output);
    });
  }
});

describe("resolveFunctionTemplate", () => {
  it("parses a template string and reports missing paths", () => {
    const r = resolveFunctionTemplate(
      { template: '{"hi": "Hello {body.nmae}", "n": "{body.name}"}' },
      hook,
    );
    expect(r.output).toEqual({ hi: "Hello ", n: "Ada" });
    expect(r.missing).toEqual(["body.nmae"]);
  });
  it("passes the input through when there is no template", () => {
    expect(resolveFunctionTemplate({ template: " " }, { a: 1 }).output).toEqual(
      { a: 1 },
    );
  });
  it("uses a JSON template held in code", () => {
    expect(
      resolveFunctionTemplate({ code: '{"x":"{a}"}' }, { a: 3 }).output,
    ).toEqual({ x: 3 });
  });
  it("uses a text that is not JSON as the template", () => {
    expect(
      resolveFunctionTemplate({ template: "Hi {a}" }, { a: "Bo" }).output,
    ).toBe("Hi Bo");
  });
});

describe("pickUpstreamSample", () => {
  const flowId = "11111111-1111-4111-8111-111111111111";
  const history = (output: unknown, startedAt: string, dropped = false) => ({
    started_at: startedAt,
    node_logs: {
      outputs_dropped: dropped,
      nodes: { [uuidV5("up", flowId) as string]: { output } },
    },
  });
  it("prefers a run in the editor over history", () => {
    const got = pickUpstreamSample(
      ["up"],
      [{ canvasId: "up", output: { live: 1 } }],
      [history({ old: 1 }, "2026-01-01")],
      flowId,
    );
    expect(got).toMatchObject({ source: "run", value: { live: 1 } });
  });
  it("takes the newest stored run and ignores runs without outputs", () => {
    const got = pickUpstreamSample(
      ["up"],
      [],
      [
        history({ a: 1 }, "2026-01-01"),
        history({ b: 2 }, "2026-03-01"),
        history({ c: 3 }, "2026-04-01", true),
      ],
      flowId,
    );
    expect(got).toMatchObject({ source: "history", value: { b: 2 } });
  });
  it("is null when nothing was recorded", () => {
    expect(pickUpstreamSample(["up"], [], [], flowId)).toBeNull();
  });
});
