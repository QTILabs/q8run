import { describe, expect, it } from "vitest";
import { LAYOUT_DX, LAYOUT_DY, tidyLayout, tileHeight } from "./autoLayout";

const node = (id: string, x: number, y: number) => ({
  id,
  position: { x, y },
});

describe("tidyLayout", () => {
  it("puts each node one column right of its furthest upstream node", () => {
    const out = tidyLayout(
      [node("a", 500, 40), node("b", 10, 300), node("c", 0, 0)],
      [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
        { source: "a", target: "c" },
      ],
    );
    expect(out.get("a")).toEqual({ x: 0, y: 0 });
    expect(out.get("b")?.x).toBe(LAYOUT_DX);
    expect(out.get("c")?.x).toBe(2 * LAYOUT_DX);
  });

  it("stacks siblings in their current vertical order", () => {
    const out = tidyLayout(
      [node("root", 0, 0), node("low", 300, 400), node("high", 300, 20)],
      [
        { source: "root", target: "low" },
        { source: "root", target: "high" },
      ],
    );
    expect(out.get("high")).toEqual({ x: LAYOUT_DX, y: 0 });
    expect(out.get("low")).toEqual({ x: LAYOUT_DX, y: LAYOUT_DY });
  });

  it("survives a cycle", () => {
    const out = tidyLayout(
      [node("a", 0, 0), node("b", 100, 0)],
      [
        { source: "a", target: "b" },
        { source: "b", target: "a" },
      ],
    );
    expect(out.size).toBe(2);
  });

  it("leaves room for a tall node so the next one does not overlap it", () => {
    const out = tidyLayout(
      [
        { id: "tall", position: { x: 0, y: 0 }, height: tileHeight(5) },
        { id: "next", position: { x: 0, y: 50 } },
      ],
      [],
    );
    const tall = out.get("tall");
    const next = out.get("next");
    expect((next?.y ?? 0) - (tall?.y ?? 0)).toBeGreaterThanOrEqual(
      tileHeight(5) + 60,
    );
  });
});
