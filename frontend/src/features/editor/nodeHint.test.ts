// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { markOpenNodeHintShown, shouldShowOpenNodeHint } from "./nodeHint";

describe("open-node hint", () => {
  beforeEach(() => localStorage.clear());

  it("shows until it has been shown once", () => {
    expect(shouldShowOpenNodeHint()).toBe(true);
    markOpenNodeHintShown();
    expect(shouldShowOpenNodeHint()).toBe(false);
  });
});
