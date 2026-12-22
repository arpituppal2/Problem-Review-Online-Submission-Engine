// Shell geometry (WS2). Renders the real stylesheets in Chromium and measures
// computed boxes, so a future edit that changes a shell measurement fails here
// instead of silently drifting from the plan's numbers.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const SRC = new URL("../", import.meta.url).pathname;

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

const CSS = cssFiles()
  .map((path) => readFileSync(path, "utf8"))
  .join("\n")
  .replace(/@import[^;]+;/g, "");

const MARKUP = `<!doctype html><html><head><style>__CSS__</style></head><body>
  <div class="v2-app" id="expanded">
    <aside class="v2-side"></aside>
    <main class="v2-panel"></main>
    <nav class="v2-nav"><a class="v2-it" href="#">Expanded</a></nav>
  </div>
  <div class="v2-app" data-collapsed="1">
    <aside class="v2-side">
      <div class="v2-brand"><button class="v2-brand__mark"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" /></button></div>
      <nav class="v2-nav"><a class="v2-it" href="#">Home</a></nav>
    </aside>
    <main class="v2-panel">
      <header class="v2-hdr"></header>
    </main>
    <footer class="v2-statusbar">
      <div class="v2-statusbar__page"></div>
      <div class="v2-floaters"><button class="v2-fl round"></button></div>
    </footer>
    <div class="v2-menu v2-help-menu"></div>
  </div>
</body></html>`;

const PEEK_MARKUP = `<!doctype html><html><head><style>__CSS__</style></head><body>
  <div class="v2-app" data-collapsed="1" data-peek="1" id="peek" style="--side:236px">
    <div class="v2-side-peek-zone"></div>
    <aside class="v2-side">
      <div class="v2-brand"><a class="v2-brand__name" href="#">Demo Review Workspace</a></div>
      <div class="v2-sidebar-search-row"><button type="button" class="v2-sidebar-search-bar">Search</button></div>
      <nav class="v2-nav"><a class="v2-it" href="#">Home</a></nav>
    </aside>
    <div class="v2-resize"></div>
    <main class="v2-panel"><header class="v2-hdr"></header></main>
    <button type="button" class="v2-rail-toggle" aria-label="Toggle sidebar"></button>
    <button type="button" class="v2-side-peek-scrim" aria-label="Close sidebar"></button>
  </div>
</body></html>`;

const FRAME_MARKUP = `<!doctype html><html><head><style>__CSS__</style></head><body>
  <div class="v2-app" id="frame-open" style="--side:244px">
    <main class="v2-panel"><div class="v2-panel__content"><div class="v2-page">
      <header class="v2-hdr"></header><div class="v2-page-body">Content</div>
    </div></div></main>
  </div>
  <div class="v2-app" data-collapsed="1" id="frame-closed" style="--side:244px">
    <main class="v2-panel"><div class="v2-panel__content"><div class="v2-page">
      <header class="v2-hdr"></header><div class="v2-page-body">Content</div>
    </div></div></main>
  </div>
</body></html>`;

const PAGE_HEAD_MARKUP = `<!doctype html><html><head><style>__CSS__</style></head><body>
  <div class="v2-app" data-collapsed="1">
    <div class="v2-exam-head"><div class="v2-exam-head__inner" data-page-head="exam">Exams</div></div>
    <header class="v2-drafts__head" data-page-head="drafts">Drafts</header>
    <header class="v2-draft-editor__head" data-page-head="draft-editor">Draft</header>
    <div class="v2-exam-take__top" data-page-head="take">Test-solve</div>
    <h1 class="v2-hub-greeting" data-page-head="greeting">Home</h1>
    <div class="v2-exam-overall" data-page-head="overall">Start test-solve</div>
  </div>
</body></html>`;

const MOTION_MARKUP = `<!doctype html><html><head><style>__CSS__</style></head><body>
  <div class="v2-app" id="nav">
    <aside class="v2-side">
      <nav class="v2-nav">
        <div class="v2-nav-sec">
          <button class="v2-grp">PROBLEMS</button>
          <div class="v2-grp-body" id="open"><div class="v2-grp-body__in">
            <a class="v2-it" href="#">One</a><a class="v2-it" href="#">Two</a>
          </div></div>
        </div>
        <div class="v2-nav-sec">
          <button class="v2-grp">EXAMS</button>
          <div class="v2-grp-body is-closed" id="closed"><div class="v2-grp-body__in">
            <a class="v2-it" href="#">Three</a><a class="v2-it" href="#">Four</a>
          </div></div>
        </div>
      </nav>
    </aside>
  </div>
  <div class="v2-app" data-collapsed="1" id="rail">
    <aside class="v2-side"><nav class="v2-nav"><a class="v2-it" href="#">Home</a></nav></aside>
    <main class="v2-panel"></main>
  </div>
</body></html>`;

const box = (page, selector) =>
  page.$eval(selector, (el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      right: style.right,
      bottom: style.bottom,
      left: style.left,
      top: style.top,
      position: style.position,
      display: style.display,
      gap: style.gap,
    };
  });

let browser;
let page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.setContent(MARKUP.replace("__CSS__", CSS));
}, 30000);

afterAll(async () => {
  await browser?.close();
});

describe("WS2 shell measurements", () => {
  it("header is 44 high as specified in the plan", async () => {
    expect((await box(page, ".v2-hdr")).height).toBe(44);
  });

  it("keeps header clearance on the fold's 318.75ms beat", async () => {
    const header = await page.$eval(".v2-hdr", (el) => {
      const s = getComputedStyle(el);
      return {
        properties: s.transitionProperty.split(",").map((v) => v.trim()),
        durations: s.transitionDuration.split(",").map((v) => v.trim()),
      };
    });
    const index = header.properties.indexOf("padding-left");
    expect(index).toBeGreaterThanOrEqual(0);
    expect(header.durations[index]).toBe("0.31875s");
    expect(header.properties).toContain("background-color");
  });

  it("clears page-owned headers from the folded rail and phone menu", async () => {
    const headPage = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    try {
      await headPage.setContent(PAGE_HEAD_MARKUP.replace("__CSS__", CSS));
      const pads = await headPage.$$eval("[data-page-head]", (els) =>
        Object.fromEntries(
          els.map((el) => [el.dataset.pageHead, getComputedStyle(el).paddingLeft]),
        ),
      );
      expect(pads).toMatchObject({
        exam: "52px",
        drafts: "52px",
        "draft-editor": "52px",
        take: "52px",
      });
      const transition = await headPage.$eval(
        '[data-page-head="exam"]',
        (el) => getComputedStyle(el).transitionDuration,
      );
      expect(transition).toContain("0.31875s");

      await headPage.setViewportSize({ width: 390, height: 844 });
      const phone = await headPage.$$eval("[data-page-head]", (els) =>
        Object.fromEntries(
          els.map((el) => [el.dataset.pageHead, getComputedStyle(el).paddingLeft]),
        ),
      );
      expect(phone).toMatchObject({
        exam: "56px",
        drafts: "56px",
        "draft-editor": "56px",
        take: "56px",
        /* The Home body clears the fixed menu through the page inset, not by
           indenting the greeting again on top of it (CH-725/CH-726). */
        greeting: "0px",
      });
      const overall = await headPage.$eval(
        '[data-page-head="overall"]',
        (el) => {
          const style = getComputedStyle(el);
          return { marginLeft: style.marginLeft, marginRight: style.marginRight };
        },
      );
      expect(overall).toEqual({ marginLeft: "56px", marginRight: "16px" });
    } finally {
      await headPage.close();
    }
  });

  it("runs the side sheet and page edge on the 318.75ms fold beat", async () => {
    const side = await page.$eval(".v2-app aside.v2-side", (el) =>
      getComputedStyle(el).transitionDuration.split(",").map((v) => v.trim()),
    );
    const panel = await page.$eval(".v2-app .v2-panel", (el) =>
      getComputedStyle(el).transitionDuration.split(",").map((v) => v.trim()),
    );
    expect(side[0]).toBe("0.31875s");
    expect(panel).toContain("0.31875s");
  });

  it("collapsing hides the fixed-width rail off the left edge", async () => {
    const rail = await page.$eval(".v2-app[data-collapsed] .v2-side", (el) => {
      const s = getComputedStyle(el);
      return {
        width: el.getBoundingClientRect().width,
        minWidth: s.minWidth,
        maxWidth: s.maxWidth,
        paddingLeft: s.paddingLeft,
        visibility: s.visibility,
        transform: s.transform,
      };
    });
    expect(rail).toMatchObject({
      width: 244,
      minWidth: "0px",
      maxWidth: "none",
      paddingLeft: "10px",
      visibility: "hidden",
    });
    // The fixed-width sheet travels fully off-screen; it never leaves a chrome
    // strip behind or becomes a second navigation layout.
    expect(rail.transform).not.toBe("none");
    expect(CSS).not.toMatch(/\.v2-side-fly\s*[{,]/);
  });

  it("collapsed hands the rail's width back to the panel", async () => {
    expect((await box(page, ".v2-app[data-collapsed] .v2-panel")).left).toBe(
      "10px",
    );
  });

  it("expands the page column into the reclaimed rail width", async () => {
    const framePage = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    await framePage.setContent(FRAME_MARKUP.replace("__CSS__", CSS));
    const measure = (selector) =>
      framePage.$eval(selector, (el) => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, left: rect.left };
      });
    const open = await measure("#frame-open .v2-panel__content");
    const closed = await measure("#frame-closed .v2-panel__content");
    expect(open.width).toBe(1186);
    expect(open.left).toBe(244);
    // The folded panel spans both 10px frame edges, and the column uses that
    // reclaimed width instead of growing equal empty gutters on either side.
    expect(closed.width).toBe(1420);
    expect(closed.left).toBe(10);
    await framePage.close();
  });

  it("nav pitch is 28 + 1 gap in the expanded bar", async () => {
    expect((await box(page, "#expanded .v2-it")).height).toBe(28);
    expect((await box(page, "#expanded .v2-nav")).gap).toBe("1px");
  });

  it("floats the panel above the tighter status bar", async () => {
    const panel = await box(page, ".v2-app[data-collapsed] .v2-panel");
    expect(panel.bottom).toBe("38px");
    const bar = await box(page, ".v2-app[data-collapsed] .v2-statusbar");
    expect(bar.position).toBe("absolute");
    expect(bar.right).toBe("10px");
    expect(bar.bottom).toBe("10px");
    expect(bar.height).toBe(28);
  });

  it("parks the remaining page actions in the status bar", async () => {
    const floater = await box(page, ".v2-statusbar .v2-floaters");
    expect(floater.position).toBe("static");
    expect(floater.right).toBe("auto");
    expect(floater.bottom).toBe("auto");
  });

  it("paints an uneven panel shadow and no hard border", async () => {
    const panel = await page.$eval(
      ".v2-app[data-collapsed] .v2-panel",
      (el) => {
        const style = getComputedStyle(el);
        return { border: style.borderTopWidth, shadow: style.boxShadow };
      },
    );
    expect(panel.border).toBe("0px");
    expect(panel.shadow).not.toBe("none");
    // The edge is an outside hairline ring plus casts offset right by their
    // visible left reach, so the rail never covers half the ring. An inset
    // line painted a dark band down the rail at retina scale.
    expect(panel.shadow).toContain("0px 0px 0px");
    expect(panel.shadow).not.toContain("inset");
    // Linear's weight: a 1px contact and a tighter lower shadow carry the
    // edge, with no wide bloom.
    expect(panel.shadow).toContain("2px 1px 2px 0px");
    expect(panel.shadow).toContain("2px 3px 6px -4px");
    expect(panel.shadow).toContain("10px 10px 24px -14px");
    expect(panel.shadow).not.toContain("30px");
  });

  it("keeps the panel edge above the open rail so the corner shadow is not cut", async () => {
    const layers = await page.$eval("#expanded", (el) => ({
      panel: getComputedStyle(el.querySelector(".v2-panel")).zIndex,
      rail: getComputedStyle(el.querySelector(".v2-side")).zIndex,
    }));
    expect(Number(layers.panel)).toBeGreaterThan(Number(layers.rail));

    const folding = await page.$eval("#expanded", (el) => {
      el.setAttribute("data-collapsed", "1");
      const layersDuringFold = {
        panel: getComputedStyle(el.querySelector(".v2-panel")).zIndex,
        rail: getComputedStyle(el.querySelector(".v2-side")).zIndex,
      };
      el.removeAttribute("data-collapsed");
      return layersDuringFold;
    });
    expect(Number(folding.panel)).toBeLessThan(Number(folding.rail));
  });

  it("help is anchored at 190/44", async () => {
    const help = await box(page, ".v2-help-menu");
    expect(help.position).toBe("fixed");
    expect(help.left).toBe("190px");
    expect(help.bottom).toBe("44px");
  });
});

describe("WS2 sidebar motion", () => {
  let motionPage;

  beforeAll(async () => {
    motionPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await motionPage.setContent(MOTION_MARKUP.replace("__CSS__", CSS));
  }, 30000);

  afterAll(async () => {
    await motionPage?.close();
  });

  it("collapses a closed section to zero height without dropping its rows", async () => {
    const open = await box(motionPage, "#open");
    const closed = await box(motionPage, "#closed");
    expect(open.height).toBe(57);
    expect(closed.height).toBe(0);
    expect(
      await motionPage.$eval(
        "#closed .v2-grp-body__in",
        (el) => getComputedStyle(el).visibility,
      ),
    ).toBe("hidden");
    expect(
      await motionPage.$eval(
        "#closed",
        (el) => el.querySelectorAll(".v2-it").length,
      ),
    ).toBe(2);
  });

  it("moves a section on one 160ms height track", async () => {
    const body = await motionPage.$eval("#open", (el) => {
      const s = getComputedStyle(el);
      return {
        property: s.transitionProperty,
        duration: s.transitionDuration,
        easing: s.transitionTimingFunction,
      };
    });
    expect(body.property).toBe("grid-template-rows");
    expect(body.duration).toBe("0.16s");
    expect(body.easing).toBe("cubic-bezier(0, 0, 0.2, 1)");
  });

  it("paints row feedback as a full-row pill", async () => {
    const pill = await motionPage.$eval("#open .v2-it", (el) => {
      const s = getComputedStyle(el, "::before");
      return {
        top: s.top,
        right: s.right,
        bottom: s.bottom,
        left: s.left,
        radius: s.borderRadius,
        transition: s.transitionProperty,
      };
    });
    expect(pill).toEqual({
      top: "0px",
      right: "0px",
      bottom: "0px",
      left: "0px",
      radius: "6px",
      transition: "background-color",
    });
  });

  it("keeps the rail's slide when a resize drag folds it", async () => {
    await motionPage.evaluate(() => {
      document.querySelector("#rail").setAttribute("data-resizing", "1");
      document.body.classList.add("v2-side-resizing", "v2-side-folding");
    });
    const rail = await motionPage.$eval("#rail .v2-side", (el) => {
      const s = getComputedStyle(el);
      return {
        properties: s.transitionProperty,
        durations: s.transitionDuration,
      };
    });
    expect(rail.properties).toContain("transform");
    expect(rail.durations).toContain("0.31875s");

    // The panel must not snap over the retracting rail while the drag is live.
    const panel = await motionPage.$eval("#rail .v2-panel", (el) => {
      const s = getComputedStyle(el);
      return { properties: s.transitionProperty, durations: s.transitionDuration };
    });
    expect(panel.properties).toContain("left");
    expect(panel.durations).toContain("0.31875s");

    await motionPage.evaluate(() => {
      document.querySelector("#rail").removeAttribute("data-resizing");
      document.body.classList.remove("v2-side-resizing", "v2-side-folding");
    });
  });

  it("slides the rail at a fixed width and delays its visibility", async () => {
    const rail = await motionPage.$eval("#rail .v2-side", (el) => {
      const s = getComputedStyle(el);
      return {
        width: el.getBoundingClientRect().width,
        transform: s.transform,
        opacity: s.opacity,
        properties: s.transitionProperty,
        durations: s.transitionDuration,
        delays: s.transitionDelay,
      };
    });
    expect(rail.width).toBe(244);
    expect(rail.transform).not.toBe("none");
    expect(rail.opacity).toBe("1");
    expect(rail.properties).toContain("transform");
    expect(rail.properties).toContain("visibility");
    expect(rail.durations).toContain("0.31875s");
    // Visibility waits for the slide to finish so the rail cannot flicker.
    expect(rail.delays).toContain("0.31875s");

    const expanded = await motionPage.$eval("#nav .v2-side", (el) => {
      const s = getComputedStyle(el);
      return {
        properties: s.transitionProperty,
        delays: s.transitionDelay,
        opacity: s.opacity,
      };
    });
    expect(expanded.opacity).toBe("1");
    expect(expanded.properties).toContain("transform");
    expect(expanded.delays).not.toContain("0.08s");
  });

  it("snaps the card geometry while the rail slides in from the side", async () => {
    const rail = await motionPage.$eval("#nav .v2-side", (el) => {
      const s = getComputedStyle(el);
      return { properties: s.transitionProperty, durations: s.transitionDuration };
    });
    const properties = rail.properties.split(",").map((v) => v.trim());
    const durations = rail.durations.split(",").map((v) => v.trim());
    const durationFor = (prop) => durations[properties.indexOf(prop)];
    // Only the horizontal transform travels. Top, width and radius land at
    // once, so unfolding cannot lift the card up from the bottom.
    expect(rail.properties).toContain("transform");
    expect(durationFor("transform")).toBe("0.31875s");
    expect(rail.properties).toContain("top");
    expect(durationFor("top")).toBe("0s");
    expect(durationFor("width")).toBe("0s");
    expect(durationFor("border-radius")).toBe("0s");
  });
});

describe("WS2 sidebar hover peek", () => {
  let peekPage;

  beforeAll(async () => {
    peekPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await peekPage.setContent(PEEK_MARKUP.replace("__CSS__", CSS));
  }, 30000);

  afterAll(async () => {
    await peekPage?.close();
  });

  it("opens a rail sheet below the header over a panel at the collapsed edge", async () => {
    const rail = await box(peekPage, "#peek .v2-side");
    expect(rail.width).toBe(236);
    // The peek sheet sits on the window edge; the panel stays at the frame.
    expect(rail.left).toBe("0px");
    // It begins just under the header, lifted 8px off the header splitter.
    expect(rail.top).toBe("46px");
    expect(rail.bottom).toBe("0px");
    expect(rail.height).toBe(854);
    expect((await box(peekPage, "#peek .v2-panel")).left).toBe("10px");
    expect(
      await peekPage.$eval("#peek .v2-brand", (el) => getComputedStyle(el).paddingLeft),
    ).toBe("6px");

    const layers = await peekPage.$eval("#peek", (el) => ({
      rail: getComputedStyle(el.querySelector(".v2-side")).zIndex,
      scrim: getComputedStyle(el.querySelector(".v2-side-peek-scrim")).zIndex,
      zone: getComputedStyle(el.querySelector(".v2-side-peek-zone")).width,
    }));
    expect(layers).toEqual({ rail: "5", scrim: "5", zone: "10px" });
    const surface = await peekPage.$eval("#peek .v2-side", (el) => {
      const s = getComputedStyle(el);
      return {
        topLeft: s.borderTopLeftRadius,
        topRight: s.borderTopRightRadius,
        bottomRight: s.borderBottomRightRadius,
        bottomLeft: s.borderBottomLeftRadius,
        shadow: s.boxShadow,
        border: s.borderRightWidth,
        bg: s.backgroundColor,
        image: s.backgroundImage,
      };
    });
    // Only the right edge curves; the left side stays flush to the window.
    expect(surface).toMatchObject({
      bg: "rgb(230, 233, 239)",
      topLeft: "0px",
      topRight: "12px",
      bottomRight: "12px",
      bottomLeft: "0px",
      border: "0px",
    });
    // The sheet lifts off the wash with a soft shadow (CH-704).
    expect(surface.shadow).not.toBe("none");
    expect(surface.shadow).toMatch(/px/);
    expect(surface.image).toBe("none");
    // The scrim both closes the peek and sets the page behind the sheet (CH-701).
    expect(
      await peekPage.$eval(
        "#peek .v2-side-peek-scrim",
        (el) => getComputedStyle(el).backgroundColor,
      ),
    ).toBe("rgba(10, 12, 16, 0.36)");
    expect(
      await peekPage.$eval("#peek .v2-side", (el) => getComputedStyle(el).visibility),
    ).toBe("visible");
  });

  it("keeps keyboard focus inside the rail's selected row", async () => {
    await peekPage.keyboard.press("Tab");
    const focus = await peekPage.$eval("#peek .v2-it", (el) => {
      if (document.activeElement !== el) el.focus();
      const s = getComputedStyle(el);
      return {
        active: document.activeElement === el,
        visible: el.matches(":focus-visible"),
        width: parseFloat(s.outlineWidth),
        offset: s.outlineOffset,
        color: s.outlineColor,
      };
    });
    expect(focus.active).toBe(true);
    expect(focus.visible).toBe(true);
    expect(focus.width).toBe(2);
    expect(focus.offset).toBe("-2px");
    // Neutral ink, never the global accent halo.
    expect(focus.color).not.toBe("rgb(37, 99, 235)");
  });

  it("keeps the peek edge free of a pill or arrow glyphs", async () => {
    const handle = await peekPage.$eval("#peek .v2-resize", (el) => {
      const s = getComputedStyle(el);
      return {
        display: s.display,
        cursor: s.cursor,
        width: el.getBoundingClientRect().width,
        text: el.textContent.trim(),
      };
    });
    expect(handle.display).toBe("none");
    expect(handle.width).toBe(0);
    expect(handle.text).toBe("");
    expect(await peekPage.$("#peek .v2-resize-pill")).toBeNull();
    expect(
      await peekPage.$eval("#peek .v2-side", (el) => el.textContent.includes("◄")),
    ).toBe(false);
  });

  it("starts the tablet peek below the header without covering its own controls", async () => {
    const tablet = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await tablet.setContent(
        PEEK_MARKUP.replace("__CSS__", CSS).replace(
          'id="peek"',
          'id="peek" data-device-mode="tablet-horizontal"'
        )
      );
      const measured = await tablet.$eval("#peek", (el) => {
        const rect = (selector) => el.querySelector(selector).getBoundingClientRect();
        return {
          side: rect(".v2-side").toJSON(),
          toggle: rect(".v2-rail-toggle").toJSON(),
          name: rect(".v2-brand__name").toJSON(),
          input: rect(".v2-sidebar-search-bar").toJSON(),
        };
      });
      // Lifted 8px off the tablet header's splitter, like the desktop sheet.
      expect(measured.side.top).toBe(48);
      expect(measured.side.bottom).toBe(768);
      expect(measured.toggle.bottom).toBeLessThanOrEqual(measured.name.top);
      expect(measured.toggle.bottom).toBeLessThanOrEqual(measured.input.top);
    } finally {
      await tablet.close();
    }
  });

  it("retracts off the left edge on the leaving attribute", async () => {
    await peekPage.$eval("#peek", (el) => {
      el.setAttribute("data-peek-leaving", "1");
    });
    await peekPage.waitForFunction(
      () =>
        getComputedStyle(document.querySelector("#peek .v2-side"))
          .visibility === "hidden",
      null,
      { timeout: 1500 },
    );
    const rail = await box(peekPage, "#peek .v2-side");
    expect(rail.width).toBe(236);
    // The peek card sits on the window edge; the panel stays at the frame.
    expect(rail.left).toBe("0px");
    expect(
      await peekPage.$eval("#peek .v2-side", (el) => getComputedStyle(el).visibility),
    ).toBe("hidden");
  });
});

describe("WS2 peek pin handoff", () => {
  let pinPage;

  beforeAll(async () => {
    pinPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await pinPage.setContent(PEEK_MARKUP.replace("__CSS__", CSS));
  }, 30000);

  afterAll(async () => {
    await pinPage?.close();
  });

  it("pins the peek sheet into the full-height rail", async () => {
    await pinPage.$eval("#peek", (el) => {
      el.setAttribute("data-collapsed", "0");
      el.setAttribute("data-peek-pinning", "1");
    });

    const rail = await pinPage.$eval("#peek .v2-side", (el) => {
      const style = getComputedStyle(el);
      return {
        zIndex: style.zIndex,
        properties: style.transitionProperty.split(",").map((v) => v.trim()),
        durations: style.transitionDuration.split(",").map((v) => v.trim()),
      };
    });
    const durationFor = (property) =>
      rail.durations[rail.properties.indexOf(property)];
    expect(rail.zIndex).toBe("5");
    expect(durationFor("top")).toBe("0.31875s");
    expect(durationFor("padding")).toBe("0.31875s");
    expect(durationFor("border-radius")).toBe("0.31875s");

    // Pinning lifts the sheet from below the header into the open rail while
    // its padding changes from the peek inset to the open rail's inset.
    await pinPage.waitForTimeout(120);
    const midway = await pinPage.$eval("#peek .v2-side", (el) => ({
      top: el.getBoundingClientRect().top,
      paddingTop: parseFloat(getComputedStyle(el).paddingTop),
    }));
    expect(midway.top).toBeGreaterThan(0);
    expect(midway.top).toBeLessThan(54);
    expect(midway.paddingTop).toBeGreaterThan(20);
    expect(midway.paddingTop).toBeLessThan(22);

    await pinPage.waitForFunction(
      () => {
        const side = document.querySelector("#peek .v2-side");
        return (
          Math.abs(side.getBoundingClientRect().top) < 0.5 &&
          Math.abs(parseFloat(getComputedStyle(side).paddingTop) - 20) < 0.1
        );
      },
      null,
      { timeout: 2000 },
    );
  }, 10000);
});

describe("WS2 phone shell measurements", () => {
  it("phone bar is 48 high with no divider", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const header = await page.$eval(".v2-hdr", (el) => {
      const s = getComputedStyle(el);
      return {
        height: el.getBoundingClientRect().height,
        border: s.borderBottomWidth,
      };
    });
    expect(header.height).toBe(48);
    expect(header.border).toBe("0px");
  });

  it("floaters sit at 16/20 and are 44px pills on a 390px phone", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const floater = await box(page, ".v2-floaters");
    expect(floater.right).toBe("16px");
    expect(floater.bottom).toBe("20px");
    const button = await page.$eval(".v2-fl.round", (el) => {
      const r = el.getBoundingClientRect();
      return {
        width: r.width,
        height: r.height,
        radius: getComputedStyle(el).borderRadius,
      };
    });
    expect(button).toEqual({ width: 44, height: 44, radius: "22px" });
  });
});

// The Scout pill sits in the bottom gutter: the strip between the panel's
// bottom edge and the viewport edge. Centering it in the 28px status bar alone
// pinned it to the gutter's top — flush with the panel on a laptop and 2px over
// its corner on a tablet. Equal gap above and below is the measure.
const GUTTER_MARKUP = `<!doctype html><html><head><style>__CSS__</style></head><body>
  <div class="v2-app" data-device-mode="tablet-vertical" data-statusbar="on" style="--side:244px">
    <main class="v2-panel"></main>
    <footer class="v2-statusbar">
      <div class="v2-statusbar__page"></div>
      <div class="v2-floaters"><button class="v2-fl v2-fl--scout">Scout</button></div>
    </footer>
  </div>
</body></html>`;

describe("Scout pill centers in the bottom gutter", () => {
  for (const [label, width, height] of [
    ["laptop", 1440, 900],
    ["tablet landscape", 1194, 834],
    ["tablet portrait", 834, 1194],
  ]) {
    it(`${label}: equal space above and below the pill`, async () => {
      await page.setViewportSize({ width, height });
      await page.setContent(GUTTER_MARKUP.replace("__CSS__", CSS));
      const measured = await page.evaluate(() => {
        const panel = document.querySelector(".v2-panel").getBoundingClientRect();
        const pill = document.querySelector(".v2-fl--scout").getBoundingClientRect();
        return {
          panelToViewport: innerHeight - panel.bottom,
          above: pill.top - panel.bottom,
          below: innerHeight - pill.bottom,
        };
      });
      expect(measured.panelToViewport).toBe(38);
      expect(measured.above).toBeGreaterThan(0);
      expect(Math.abs(measured.above - measured.below)).toBeLessThanOrEqual(0.5);
    });
  }
});
