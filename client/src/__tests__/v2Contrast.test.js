// G4 text-contrast audit. The token reference test pins v6 values; this test
// proves the values actually used for readable UI text reach WCAG AA 4.5:1 on
// the surfaces they sit on. It also catches the old IBM Plex declaration
// creeping back into the runtime bundle.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = new URL("../", import.meta.url).pathname;
const read = (relative) => readFileSync(join(SRC, relative), "utf8");
const v2Tokens = read("v2/styles/tokens.css");
const globalTokens = read("styles/tokens.css");

const block = (css, selector) => {
  const start = css.search(selector);
  expect(start, `selector ${selector} not found`).toBeGreaterThan(-1);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const declarations = {};
  for (const match of css.slice(open + 1, close).matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    declarations[`--${match[1]}`] = match[2].trim();
  }
  return declarations;
};

const themeTokens = {
  light: block(v2Tokens, /:root,\s*\[data-theme="light"\]\s*\{/),
  dark: block(v2Tokens, /\[data-theme="dark"\]\s*\{/),
  reading: block(v2Tokens, /\[data-theme="reading"\]\s*\{/),
};

const rawColor = (value) => {
  const text = String(value || "").trim();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const expanded = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
    return [0, 2, 4].map((i) => parseInt(expanded.slice(i, i + 2), 16));
  }
  const rgb = text.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  throw new Error(`Unsupported colour: ${text}`);
};

const opaque = (token, tokens, under = "#ffffff") => {
  const value = rawColor(tokens[token]);
  if (value.length === 3) return value;
  const [r, g, b, alpha] = value;
  const [br, bg, bb] = rawColor(under);
  return [
    Math.round(r * alpha + br * (1 - alpha)),
    Math.round(g * alpha + bg * (1 - alpha)),
    Math.round(b * alpha + bb * (1 - alpha)),
  ];
};

const luminance = ([r, g, b]) => {
  const channel = (value) => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

const contrast = (foreground, background) => {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

const ratio = (token, surface, tokens) =>
  contrast(opaque(token, tokens), opaque(surface, tokens));

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (path.endsWith(".css")) out.push(path);
  }
  return out;
};

describe("V2 runtime typography", () => {
  it("uses Google Sans Flex and Geist Mono, with no IBM Plex declaration", () => {
    expect(block(v2Tokens, /:root\s*\{\s*--font:/)["--font"]).toContain("Google Sans Flex");
    expect(block(v2Tokens, /:root\s*\{\s*--font:/)["--mono"]).toContain("Geist Mono");
    expect(globalTokens).toContain('"Google Sans Flex"');
    expect(globalTokens).toContain('"Geist Mono"');

    const declarations = walk(join(SRC))
      .map((path) => ({ path, css: readFileSync(path, "utf8") }))
      .filter(({ css }) => /font-family\s*:\s*["']?IBM Plex/i.test(css))
      .map(({ path }) => path.replace(SRC, ""));
    expect(declarations).toEqual([]);
  });
});

describe("dark panel edge", () => {
  it("stays visible against both the canvas and the panel", () => {
    const dark = themeTokens.dark;
    const edge = opaque("--panel-edge", dark, dark["--bg"]);
    expect(contrast(edge, opaque("--bg", dark))).toBeGreaterThan(1.4);
    expect(contrast(edge, opaque("--panel", dark))).toBeGreaterThan(1.4);
    expect(parseFloat(dark["--panel-hairline"])).toBeGreaterThanOrEqual(80);
  });
});

describe("diff green token", () => {
  it("aliases --good to the theme --ok green so added lines stay readable in dark mode", () => {
    for (const [theme, tokens] of Object.entries(themeTokens)) {
      expect(tokens["--good"], theme).toBe("var(--ok)");
    }
  });
});

describe.each(Object.entries(themeTokens))("%s theme readable text contrast", (theme, tokens) => {
  it("meets 4.5:1 on the surfaces and tinted status fields it uses", () => {
    const failures = [];
    const surfaces = ["--bg", "--panel", "--raised"];
    const textTokens = ["--t1", "--t2", "--t3", "--t4", "--accent"];

    for (const token of textTokens) {
      for (const surface of surfaces) {
        const value = ratio(token, surface, tokens);
        if (value < 4.5) failures.push(`${token} on ${surface}: ${value.toFixed(2)}`);
      }
    }

    for (const [token, soft] of [
      ["--ok", "--ok-soft"],
      ["--bad", "--bad-soft"],
      ["--warn", "--warn-soft"],
    ]) {
      const panel = opaque("--panel", tokens);
      const tinted = opaque(soft, tokens, `#${panel.map((n) => n.toString(16).padStart(2, "0")).join("")}`);
      const value = contrast(opaque(token, tokens), tinted);
      if (value < 4.5) failures.push(`${token} on ${soft}: ${value.toFixed(2)}`);
    }

    for (const [token, surface] of [
      ["--on-accent", "--accent"],
      ["--on-ink", "--ink"],
    ]) {
      const value = ratio(token, surface, tokens);
      if (value < 4.5) failures.push(`${token} on ${surface}: ${value.toFixed(2)}`);
    }

    expect(failures, `${theme} contrast failures`).toEqual([]);
  });
});
