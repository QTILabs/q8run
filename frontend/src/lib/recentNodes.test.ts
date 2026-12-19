// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { readRecentNodes, rememberNode } from "./recentNodes";

describe("recent nodes", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the newest first, without repeats, capped at five", () => {
    for (const t of ["a", "b", "c", "d", "e", "f", "c"]) rememberNode(t);
    expect(readRecentNodes()).toEqual(["c", "f", "e", "d", "b"]);
  });

  it("ignores corrupt storage", () => {
    localStorage.setItem("q8.recentNodes", "{nope");
    expect(readRecentNodes()).toEqual([]);
  });
});
