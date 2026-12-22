// Raised edges (CH-215).
//
// Every raised control and card gets the same faint hairline plus a lower
// cast. The edge must come from the panel's contrast-driven tokens, and no v2
// stylesheet may fall back to a flat neutral border on a box.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const v2Css = [];
const walk = (directory) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      walk(new URL(`${entry.name}/`, directory));
    } else if (entry.name.endsWith(".css")) {
      v2Css.push({
        path: entry.name,
        css: readFileSync(new URL(entry.name, directory), "utf8"),
      });
    }
  }
};
walk(new URL("../v2/", import.meta.url));

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A component can be declared more than once (base plus a view override), so
// join every exact-selector rule before checking its properties.
const bodyOf = (css, selector) => {
  const pattern = new RegExp(`${escapeRegex(selector)}(?=\\s*[,{])`, "g");
  const matches = [...css.matchAll(pattern)];
  expect(matches.length, `${selector} is declared`).toBeGreaterThan(0);
  return matches
    .map((match) => {
      const open = css.indexOf("{", match.index);
      const close = css.indexOf("}", open);
      return css.slice(open + 1, close);
    })
    .join("\n");
};

const tokens = read("../v2/styles/tokens.css");
const primitives = read("../v2/styles/primitives.css");
const ui = read("../v2/ui/ui.css");
const inventory = read("../v2/pages/Inventory.css");
const drafts = read("../v2/pages/Drafts.css");
const archive = read("../v2/pages/Archive.css");
const exams = read("../v2/pages/Exams.css");
const inbox = read("../v2/pages/Inbox.css");
const leaderboard = read("../v2/pages/Leaderboard.css");

const raised = [
  [primitives, ".btn.secondary"],
  [primitives, ".input"],
  [ui, ".v2-btn--secondary"],
  [ui, ".v2-field__input"],
  [inventory, ".v2-invx-search"],
  [archive, ".v2-archive-scope"],
  [exams, ".v2-exam-tabs button"],
  [inbox, ".v2-inbox-tab"],
  [leaderboard, ".v2-lb-tabs"],
  [read("../v2/pages/Settings.css"), ".v2-settings-prev"],
];

const hairline = /border:\s*(?:1px|var\(--hairline\)) solid var\(--edge-line\)/;
const lowerCast = /box-shadow:\s*var\(--edge-(?:shadow|shadow-card)\)/;

describe("V2 raised edge", () => {
  it("derives both edge layers from the panel's contrast tokens", () => {
    expect(tokens).toContain(
      "--edge-line: color-mix(in srgb, var(--panel-edge) 85%, transparent);",
    );
    const castTokens = tokens.slice(
      tokens.indexOf("--edge-shadow:"),
      tokens.indexOf("--edge-shadow-card:"),
    );
    expect(castTokens).toContain("--panel-shadow-contact");
    expect(castTokens).toContain("--panel-shadow-cast");
    expect(
      tokens.slice(tokens.indexOf("--edge-shadow-card:")),
    ).toContain("--panel-shadow-contact");
  });

  it("uses the hairline and lower cast on shared controls and page surfaces", () => {
    for (const [css, selector] of raised) {
      const body = bodyOf(css, selector);
      expect(body, `${selector} uses the edge hairline`).toMatch(hairline);
      expect(body, `${selector} uses the lower cast`).toMatch(lowerCast);
    }

    expect(bodyOf(drafts, ".v2-draft-card")).toMatch(
      /box-shadow:\s*var\(--edge-shadow-card\)/,
    );
    expect(bodyOf(ui, ".v2-dialog")).toMatch(hairline);
    expect(bodyOf(ui, ".v2-menu")).toMatch(hairline);
  });

  it("leaves no neutral full border in the v2 stylesheets", () => {
    const neutralBorder =
      /border:\s*(?:1px|var\(--hairline\)) solid var\(--(?:line|line-2|panel-edge|v2-border|linear-border)\b/;
    const offenders = v2Css
      .map(({ path, css }) => ({
        path,
        css: css.replace(/\/\*[\s\S]*?\*\//g, ""),
      }))
      .filter(({ css }) => neutralBorder.test(css))
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });
});
