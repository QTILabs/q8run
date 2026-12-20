/*
 * Rasterises the approved logo (public/q8run-icon.svg) into the PNG icons that
 * iOS and installed web apps need. Nothing is drawn by hand: resvg renders the
 * SVG as is. Run `bun run scripts/make-icons.ts` after the logo changes.
 *
 * - apple-touch-icon.png (180): iOS rounds the corners itself and fills
 *   transparent corners with black, so this one is composited on the brand
 *   colour; the tile's own rounded corners disappear into it.
 * - icon-192.png / icon-512.png: the tile as drawn (transparent corners), for
 *   the web app manifest.
 */
import { Resvg } from "@resvg/resvg-js";

const publicDir = new URL("../public/", import.meta.url);
const svg = await Bun.file(new URL("q8run-icon.svg", publicDir)).text();
const BRAND = "#ff4f1f"; // the tile's own fill (see styles/tokens.css --brand)

function render(size: number, background?: string): Uint8Array {
  return new Resvg(svg, {
    fitTo: { mode: "width", value: size },
    ...(background ? { background } : {}),
  })
    .render()
    .asPng();
}

await Bun.write(new URL("apple-touch-icon.png", publicDir), render(180, BRAND));
await Bun.write(new URL("icon-192.png", publicDir), render(192));
await Bun.write(new URL("icon-512.png", publicDir), render(512));
console.log("wrote apple-touch-icon.png (180), icon-192.png, icon-512.png");
