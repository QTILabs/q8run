import { describe, expect, it } from "vitest";
import { createInputSample } from "./inputSample";

describe("createInputSample", () => {
  it("sends an insert to the most recently registered editor", () => {
    const sample = createInputSample(() => []);
    const got: string[] = [];
    sample.registerInsert((p) => got.push(`a:${p}`));
    const unregisterB = sample.registerInsert((p) => got.push(`b:${p}`));
    sample.insert("body.name");
    unregisterB();
    sample.insert("ignored");
    expect(got).toEqual(["b:body.name"]);
  });

  it("an editor that was replaced does not unregister its successor", () => {
    const sample = createInputSample(() => []);
    const got: string[] = [];
    const unregisterA = sample.registerInsert((p) => got.push(`a:${p}`));
    sample.registerInsert((p) => got.push(`b:${p}`));
    unregisterA();
    sample.insert("x");
    expect(got).toEqual(["b:x"]);
  });
});
