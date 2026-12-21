import { readFileSync } from "node:fs";
import { resolve } from "node:path";
// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OutputAddon } from "./OutputAddon";
import {
  CONNECTION_RADIUS_PX,
  HANDLE_HIT_PX,
  HANDLE_SIZE_PX,
} from "./handleHit";

const css = readFileSync(
  resolve(process.cwd(), "src/styles/globals.css"),
  "utf8",
);

describe("port handle target", () => {
  it("is at least 20px, larger than the dot, and centred on it", () => {
    const hit = /--q8-handle-hit:\s*(\d+)px/.exec(css);
    expect(Number(hit?.[1])).toBe(HANDLE_HIT_PX);
    expect(HANDLE_HIT_PX).toBeGreaterThanOrEqual(20);
    expect(HANDLE_HIT_PX).toBeGreaterThan(HANDLE_SIZE_PX);
    // The target is a pseudo-element, so the dot keeps its position and size.
    expect(css).toMatch(
      /\.solid-flow__handle::before\s*{[^}]*translate\(-50%, -50%\)/,
    );
  });

  it("shows a crosshair over a connectable handle", () => {
    expect(css).toMatch(
      /\.solid-flow__handle\.connectable\s*{\s*cursor:\s*crosshair/,
    );
  });

  it("snaps a drop within at least 20px of a handle", () => {
    expect(CONNECTION_RADIUS_PX).toBeGreaterThanOrEqual(20);
  });
});

describe("the box beside an output handle", () => {
  const disposers: Array<() => void> = [];
  afterEach(() => {
    for (const dispose of disposers.splice(0)) dispose();
    document.body.innerHTML = "";
  });

  function mount(onAdd = vi.fn()) {
    const host = document.createElement("div");
    document.body.append(host);
    disposers.push(
      render(
        () => (
          <OutputAddon
            top="50%"
            name="Output"
            showName
            isError={false}
            showAdd
            onAdd={onAdd}
          />
        ),
        host,
      ),
    );
    flush();
    return host;
  }

  it("lets a pointer-down through to the handle underneath", () => {
    const box = mount().querySelector('[data-testid="output-addon"]');
    // It overlaps the handle's right half; it must not take the pointer.
    expect(box?.classList.contains("pointer-events-none")).toBe(true);
  });

  it("keeps the add button clickable and out of node dragging", () => {
    const onAdd = vi.fn();
    const button = mount(onAdd).querySelector("button");
    expect(button?.classList.contains("pointer-events-auto")).toBe(true);
    expect(button?.classList.contains("nodrag")).toBe(true);
    button?.click();
    expect(onAdd).toHaveBeenCalledOnce();
  });
});
