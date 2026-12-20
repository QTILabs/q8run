// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { Logo } from "./Logo";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Logo", () => {
  it("is raster: no inline SVG, every image labelled (the hidden theme copy is display:none)", () => {
    const dispose = render(
      () => (
        <>
          <Logo />
          <Logo variant="icon" />
        </>
      ),
      document.body,
    );
    flush();
    expect(document.querySelector("svg")).toBeNull();
    const images = [...document.querySelectorAll("img")];
    // wordmark (light + dark copy) and the icon tile.
    expect(images).toHaveLength(3);
    expect(images.every((i) => i.alt === "q8run")).toBe(true);
    expect(images.every((i) => /\.png/.test(i.getAttribute("src") ?? ""))).toBe(
      true,
    );
    dispose();
  });
});
