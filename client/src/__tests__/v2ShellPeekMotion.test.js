import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const shellCss = readFileSync(
  new URL("../v2/styles/shell.css", import.meta.url),
  "utf8",
);
const shellJsx = readFileSync(
  new URL("../v2/shell/Shell.jsx", import.meta.url),
  "utf8",
);
const sidebarPrefs = readFileSync(
  new URL("../v2/shell/sidebarPrefs.js", import.meta.url),
  "utf8",
);

describe("Shell peek motion", () => {
  it("fades the scrim on the rail's fold beat in both directions", () => {
    expect(shellCss).toMatch(
      /\.v2-side-peek-scrim\s*\{[^}]*animation:\s*v2-scrim-in\s+var\(--motion-duration-fold\)\s+var\(--motion-ease-fold\)/s,
    );
    expect(shellCss).toMatch(
      /\.v2-app\[data-peek-leaving="1"\]\s+\.v2-side-peek-scrim\s*\{[^}]*animation:\s*v2-peek-scrim-out\s+var\(--motion-duration-fold\)\s+var\(--motion-ease-fold\)/s,
    );
  });

  it("keeps the peek handoffs on the shortened side beat", () => {
    expect(shellJsx).toContain("const PEEK_EXIT_MS = 409;");
    expect(shellJsx).toContain("const PEEK_PIN_MS = 334;");
    expect(sidebarPrefs).toContain("export const SIDE_REOPEN_MS = 319;");
  });

  it("pins the peek to the open rail without dropping it under the page", () => {
    expect(shellCss).toMatch(
      /\.v2-app\[data-peek-pinning="1"\]\[data-peek="1"\]\[data-collapsed="0"\] aside\.v2-side\s*\{[^}]*z-index:\s*5[^}]*transition:[^}]*top var\(--motion-duration-fold\)[^}]*padding var\(--motion-duration-fold\)[^}]*border-radius var\(--motion-duration-fold\)/s,
    );
    expect(shellCss).toMatch(
      /\.v2-app\[data-peek-pinning="1"\]\s+\.v2-side-peek-scrim\s*\{[^}]*animation:\s*v2-peek-scrim-out\s+var\(--motion-duration-fold\)\s+var\(--motion-ease-fold\)/s,
    );
  });
});
