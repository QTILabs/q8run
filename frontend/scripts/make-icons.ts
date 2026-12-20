/*
 * Rasterises the approved logo (../assets/logo/q8run-icon.svg, the repo asset)
 * into the raster icons the browser needs. The frontend serves no SVG icons. Nothing is drawn by hand: resvg renders the
 * SVG as is. Run `bun run scripts/make-icons.ts` after the logo changes.
 *
 * - apple-touch-icon.png (180): iOS rounds the corners itself and fills
 *   transparent corners with black, so this one is composited on the brand
 *   colour; the tile's own rounded corners disappear into it.
 * - favicon.ico: 16/32/48 px PNG entries (every browser, incl. Safari, accepts
 *   it; no SVG favicon to parse).
 * - icon-192.png / icon-512.png: the tile as drawn (transparent corners), for
 *   the web app manifest.
 */
import { Resvg } from "@resvg/resvg-js";

const publicDir = new URL("../public/", import.meta.url);
const svg = await Bun.file(
  new URL("../../assets/logo/q8run-icon.svg", import.meta.url),
).text();
const BRAND = "#ff4f1f"; // the tile's own fill (see styles/tokens.css --brand)

function render(size: number, background?: string): Uint8Array {
  return new Resvg(svg, {
    fitTo: { mode: "width", value: size },
    ...(background ? { background } : {}),
  })
    .render()
    .asPng();
}

/** ICO container with PNG-compressed entries (valid since Vista; all browsers). */
function ico(sizes: number[]): Uint8Array {
  const images = sizes.map((s) => render(s));
  const header = new Uint8Array(6 + 16 * images.length);
  const view = new DataView(header.buffer);
  view.setUint16(2, 1, true); // type: icon
  view.setUint16(4, images.length, true);
  let offset = header.length;
  images.forEach((png, i) => {
    const at = 6 + 16 * i;
    header[at] = sizes[i] ?? 0; // width (0 would mean 256)
    header[at + 1] = sizes[i] ?? 0;
    view.setUint16(at + 4, 1, true); // planes
    view.setUint16(at + 6, 32, true); // bits per pixel
    view.setUint32(at + 8, png.length, true);
    view.setUint32(at + 12, offset, true);
    offset += png.length;
  });
  const out = new Uint8Array(offset);
  out.set(header);
  let pos = header.length;
  for (const png of images) {
    out.set(png, pos);
    pos += png.length;
  }
  return out;
}

await Bun.write(new URL("favicon.ico", publicDir), ico([16, 32, 48]));
await Bun.write(new URL("favicon-32.png", publicDir), render(32));
await Bun.write(new URL("apple-touch-icon.png", publicDir), render(180, BRAND));
await Bun.write(new URL("icon-192.png", publicDir), render(192));
await Bun.write(new URL("icon-512.png", publicDir), render(512));
/*
 * In-app logo: raster, so the app ships no SVG logo markup. The wordmark's
 * letters are drawn in currentColor, so it is rendered once per theme with the
 * theme's foreground colour (light #0b0b0c, dark #fafafa); the CSS shows the
 * one that matches. Height 112 px is 2x the largest use (h-14), so it stays
 * sharp on Retina when scaled down.
 */
const logoDir = new URL("../src/assets/logo/", import.meta.url);
const wordmark = await Bun.file(
  new URL("../../assets/logo/q8run-wordmark.svg", import.meta.url),
).text();
const wordmarkPng = (color: string) =>
  new Resvg(wordmark.replaceAll("currentColor", color), {
    fitTo: { mode: "height", value: 112 },
  })
    .render()
    .asPng();
await Bun.write(new URL("wordmark-light.png", logoDir), wordmarkPng("#0b0b0c"));
await Bun.write(new URL("wordmark-dark.png", logoDir), wordmarkPng("#fafafa"));
await Bun.write(new URL("icon.png", logoDir), render(64));
console.log("wrote favicon, touch, manifest and in-app logo PNGs");
