// Reduced-motion proof (WS1).
//
// Renders the real stylesheets in Chromium under `prefers-reduced-motion:
// reduce` and reads computed styles. It asserts durations are finite numbers
// (not NaN/empty), that animation/transition/iteration are neutralised for
// representative classes including a ::after transition, and — as a negative
// control — that the same classes keep their real motion when the universal
// reduced-motion rule is removed from the sheet.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const SRC = new URL("../", import.meta.url).pathname;

// Vendor CSS is compiled third-party output and outside this migration.
const cssFiles = (dir = SRC, out = []) => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "node_modules") cssFiles(path, out);
    } else if (path.endsWith(".css") && !path.includes("vendor/plane.css")) {
      out.push(path);
    }
  }
  return out;
};

const sheetFor = (exclude = null) =>
  cssFiles()
    .filter((path) => !exclude || !path.endsWith(exclude))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n")
    .replace(/@import[^;]+;/g, "");

const CSS = sheetFor();
const CSS_WITHOUT_REDUCED = sheetFor("v2/styles/motion.css").replace(
  /@media\s*\(prefers-reduced-motion:[^)]*\)\s*\{[\s\S]*?\n\}/g,
  "",
);

const ms = (value) => {
  const first = String(value).split(",")[0].trim();
  // Chromium serialises tiny values as seconds in exponent form ("1e-05s").
  const match = first.match(/^([\d.]+(?:e[-+]?\d+)?)(ms|s)$/i);
  if (!match) return Number.NaN;
  return match[2].toLowerCase() === "s"
    ? Number(match[1]) * 1000
    : Number(match[1]);
};

const MARKUP = `
  <!doctype html><html><head><style>__CSS__</style></head><body>
    <button class="v2-btn" type="button">Action</button>
    <div class="v2-side-resize" style="position:relative"></div>
    <div class="spin"></div>
    <div class="cascade-stagger-2"></div>
    <div class="skeleton"></div>
  </body></html>
`;

const computed = (page, selector, pseudo = null) =>
  page.evaluate(
    ({ selector, pseudo }) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element, pseudo);
      return {
        animationDuration: style.animationDuration,
        animationDelay: style.animationDelay,
        animationIterationCount: style.animationIterationCount,
        transitionDuration: style.transitionDuration,
        transitionDelay: style.transitionDelay,
      };
    },
    { selector, pseudo },
  );

const expectNeutral = (style, label) => {
  expect(style, `${label} exists`).toBeTruthy();
  const transition = ms(style.transitionDuration);
  const animation = ms(style.animationDuration);
  expect(
    Number.isFinite(transition),
    `${label} transition duration is numeric (${style.transitionDuration})`,
  ).toBe(true);
  expect(
    Number.isFinite(animation),
    `${label} animation duration is numeric (${style.animationDuration})`,
  ).toBe(true);
  expect(transition, `${label} transition is neutralised`).toBeLessThanOrEqual(
    0.01,
  );
  expect(animation, `${label} animation is neutralised`).toBeLessThanOrEqual(
    0.01,
  );
  expect(ms(style.transitionDelay), `${label} transition delay`).toBe(0);
  expect(ms(style.animationDelay), `${label} animation delay`).toBe(0);
  expect(style.animationIterationCount, `${label} iteration count`).toBe("1");
};

let browser;
let page;
let control;

beforeAll(async () => {
  browser = await chromium.launch();
  const context = await browser.newContext({ reducedMotion: "reduce" });
  page = await context.newPage();
  await page.setContent(MARKUP.replace("__CSS__", CSS));

  control = await context.newPage();
  await control.setContent(MARKUP.replace("__CSS__", CSS_WITHOUT_REDUCED));
}, 30000);

afterAll(async () => {
  await browser?.close();
});

describe("prefers-reduced-motion: reduce", () => {
  it("neutralises a primitives transition class with finite computed values", async () => {
    expectNeutral(await computed(page, ".v2-btn"), ".v2-btn");
  });

  it("neutralises a transition on ::after", async () => {
    const style = await computed(page, ".v2-side-resize", "::after");
    expect(style, "::after computed style").toBeTruthy();
    expect(Number.isFinite(ms(style.transitionDuration))).toBe(true);
    expect(ms(style.transitionDuration)).toBeLessThanOrEqual(0.01);
    expect(ms(style.transitionDelay)).toBe(0);
  });

  it("stops looping animations", async () => {
    for (const selector of [".spin", ".skeleton"]) {
      const style = await computed(page, selector);
      if (!style) continue;
      expectNeutral(style, selector);
    }
  });

  it("neutralises a staggered enter animation and its delay", async () => {
    expectNeutral(
      await computed(page, ".cascade-stagger-2"),
      ".cascade-stagger-2",
    );
  });

  it("keeps real motion when the universal rule is removed (negative control)", async () => {
    const button = await computed(control, ".v2-btn");
    expect(
      ms(button.transitionDuration),
      "control transition keeps its real duration",
    ).toBeGreaterThan(0.01);
    const spin = await computed(control, ".spin");
    expect(spin.animationIterationCount, "control loop still iterates").toBe(
      "infinite",
    );
    expect(ms(spin.animationDuration)).toBeGreaterThan(0.01);
  });
});
