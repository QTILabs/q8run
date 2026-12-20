import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
 * WCAG contrast of the real design tokens, read from the stylesheets (not a
 * copy), in both themes. Text pairs need 4.5:1; borders, rings and icons that
 * carry meaning need 3:1 (WCAG 1.4.11). Fails when a token edit breaks either.
 */
const css = ["solid-ui.css", "tokens.css"]
  .map((f) => readFileSync(new URL(`./${f}`, import.meta.url), "utf8"))
  .join("\n");

type Rgb = [number, number, number]; // linear sRGB, 0..1
interface Color {
  rgb: Rgb;
  alpha: number;
}

function block(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`, "g");
  for (const m of css.matchAll(re)) {
    for (const d of (m[1] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      out[d[1] as string] = (d[2] as string).trim();
    }
  }
  return out;
}

const light = block(":root");
const dark = { ...light, ...block("\\.dark") };

function parse(value: string, vars: Record<string, string>): Color {
  const v = value.trim();
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  if (ref) return parse(vars[ref[1] as string] as string, vars);
  const hex = v.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = Number.parseInt(hex[1] as string, 16);
    const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255;
      return s > 0.04045 ? ((s + 0.055) / 1.055) ** 2.4 : s / 12.92;
    });
    return { rgb: lin as Rgb, alpha: 1 };
  }
  const ok = v.match(
    /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)(%?))?\s*\)$/,
  );
  if (!ok) throw new Error(`Cannot parse colour: ${value}`);
  const [L, C, h] = [Number(ok[1]), Number(ok[2]), Number(ok[3])];
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const rgb: Rgb = [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
  const alpha =
    ok[4] === undefined ? 1 : ok[5] ? Number(ok[4]) / 100 : Number(ok[4]);
  return { rgb, alpha };
}

const encode = (c: number) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
const decode = (s: number) =>
  s > 0.04045 ? ((s + 0.055) / 1.055) ** 2.4 : s / 12.92;

/** Alpha-composites like a browser: blending happens on gamma-encoded sRGB. */
const mix = (over: Color, under: Color, t = over.alpha): Color => ({
  rgb: over.rgb.map((c, i) =>
    decode(encode(c) * t + encode(under.rgb[i] as number) * (1 - t)),
  ) as Rgb,
  alpha: 1,
});
const luminance = ({ rgb: [r, g, b] }: Color) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;
const ratio = (a: Color, b: Color) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi as number) + 0.05) / ((lo as number) + 0.05);
};

const themes = { light, dark } as const;

function pair(
  theme: keyof typeof themes,
  fg: string,
  bg: string,
  tint?: [string, number],
) {
  const vars = themes[theme];
  const page = parse(vars["--background"] as string, vars);
  let back = mix(parse(bg, vars), page);
  if (tint) back = mix({ ...parse(tint[0], vars), alpha: tint[1] }, back);
  const front = mix(parse(fg, vars), back);
  return ratio(front, back);
}

const v = (name: string) => `var(--${name})`;

/** [description, foreground, background, minimum, tint?] */
const TEXT: [string, string, string, number, [string, number]?][] = [
  ["body text", v("foreground"), v("background"), 4.5],
  ["card text", v("card-foreground"), v("card"), 4.5],
  ["popover text", v("popover-foreground"), v("popover"), 4.5],
  ["primary button", v("primary-foreground"), v("primary"), 4.5],
  ["secondary", v("secondary-foreground"), v("secondary"), 4.5],
  ["muted text on page", v("muted-foreground"), v("background"), 4.5],
  ["muted text on card", v("muted-foreground"), v("card"), 4.5],
  ["muted text on muted", v("muted-foreground"), v("muted"), 4.5],
  ["accent hover", v("accent-foreground"), v("accent"), 4.5],
  ["sidebar text", v("sidebar-foreground"), v("sidebar"), 4.5],
  ["sidebar muted text", v("muted-foreground"), v("sidebar"), 4.5],
  ["sidebar active", v("sidebar-accent-foreground"), v("sidebar-accent"), 4.5],
  [
    "sidebar primary",
    v("sidebar-primary-foreground"),
    v("sidebar-primary"),
    4.5,
  ],
  ["brand fill", v("brand-foreground"), v("brand"), 4.5],
  ["brand-strong fill", v("brand-strong-foreground"), v("brand-strong"), 4.5],
  ["error text on page", v("error"), v("background"), 4.5],
  ["error text on card", v("error"), v("card"), 4.5],
  ["destructive text on page", v("destructive"), v("background"), 4.5],
  ["error fill", v("error-foreground"), v("error"), 4.5],
  ["error badge", v("error"), v("card"), 4.5, [v("error"), 0.12]],
];
for (const s of ["success", "warning", "info"]) {
  TEXT.push(
    [`${s} text on page`, v(s), v("background"), 4.5],
    [`${s} text on card`, v(s), v("card"), 4.5],
    [`${s} fill`, v(`${s}-foreground`), v(s), 4.5],
    [`${s} badge`, v(s), v("card"), 4.5, [v(s), 0.12]],
  );
}

/** Non-text parts that carry meaning: 3:1. */
const GRAPHIC: [string, string, string, number, [string, number]?][] = [
  ["focus ring on page", v("ring"), v("background"), 3],
  ["focus ring on card", v("ring"), v("card"), 3],
  ["input border on page", v("input"), v("background"), 3],
  ["primary control on page", v("primary"), v("background"), 3],
  ["port any", v("port-any"), v("card"), 3],
];
for (const c of [
  "input",
  "process",
  "output",
  "logic",
  "data",
  "ai",
  "communication",
  "security",
  "plugin",
]) {
  GRAPHIC.push(
    [`category ${c} on card`, v(`cat-${c}`), v("card"), 3],
    // The node icon sits in a 20% chip on a 12% header tint of its own colour.
    [
      `category ${c} icon chip`,
      v(`cat-${c}`),
      v("card"),
      3,
      [v(`cat-${c}`), 0.2],
    ],
  );
}
for (const p of [
  "string",
  "number",
  "boolean",
  "object",
  "array",
  "binary",
  "error",
]) {
  GRAPHIC.push([`port ${p} on card`, v(`port-${p}`), v("card"), 3]);
}

describe.each(Object.keys(themes) as (keyof typeof themes)[])(
  "contrast (%s theme)",
  (theme) => {
    it.each(TEXT)("text: %s", (_name, fg, bg, min, tint) => {
      expect(pair(theme, fg, bg, tint)).toBeGreaterThanOrEqual(min);
    });
    it.each(GRAPHIC)("graphic: %s", (_name, fg, bg, min, tint) => {
      expect(pair(theme, fg, bg, tint)).toBeGreaterThanOrEqual(min);
    });
  },
);
