// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { Logo } from "./Logo";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Logo", () => {
  it("inlines the wordmark so its letters follow the page text colour", () => {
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
    const [wordmark, icon] = [...document.querySelectorAll("span > svg")];
    // An <img> would isolate the SVG from the theme; inline keeps currentColor live.
    expect(document.querySelector("img")).toBeNull();
    expect(wordmark?.innerHTML).toContain("currentColor");
    // The mark keeps the brand colour in both themes.
    expect(wordmark?.innerHTML).toContain("#FF4F1F");
    expect(icon?.innerHTML).toContain("#FF4F1F");
    dispose();
  });
});
