// @vitest-environment jsdom
//
// Home routes people to one of four queues. The old widget canvas, desk
// customization, status strip and card rail are gone; the greeting plays once
// and the filter is the only secondary control.
import React from "react";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import postcss from "postcss";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../utils/api.js", () => ({ default: { get } }));

import Home from "../v2/pages/Home.jsx";
import { setUnreadCount } from "../utils/unreadCount.js";

expect.extend(jestDomMatchers);
afterEach(() => {
  cleanup();
  setUnreadCount(0);
});

const COCKPIT = {
  attention: {
    assembling: [{ id: "exam-1", name: "Spring Open 2026", filled: 6, total: 10 }],
  },
  needsReview: [
    {
      id: "p1",
      displayId: "P-1042",
      latex: "Find the remainder when $2^{20} + 1$ is divided by 41.",
      unresolvedCount: 2,
      lastFeedbackAuthor: "Dana",
      lastFeedbackAuthorId: "u-dana",
      lastFeedbackAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      eloRating: 1742,
      createdAt: new Date().toISOString(),
    },
  ],
  reviewQueue: [
    {
      id: "p2",
      displayId: "P-231",
      latex: "In $\\triangle ABC$, $AB = 13$ and $AC = 14$.",
      authorName: "Sam",
      authorId: "u-sam",
      topics: ["Geometry", "Algebra"],
      difficulty: 6,
      eloRating: 1685,
      createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ],
  myProblems: [],
  recentActivity: Array.from({ length: 7 }, (_, index) => ({
    id: `act-${index}`,
    type: "submission",
    problemId: `a${index}`,
    displayId: `A-${index}`,
    userName: "Sam",
    description: `Activity item ${index}`,
    createdAt: new Date(Date.now() - (index + 1) * 60 * 60 * 1000).toISOString(),
  })),
  strip: { written: 118, inReview: 9, endorsed: 61, idea: 42, archived: 7, examsAssembling: 1 },
};

const SCRATCHPAD = {
  files: [
    {
      id: "d1",
      name: "Problem ideas",
      content: "Inradius of AIB",
      tags: ["Ideas"],
      updatedAt: Date.now() - 60 * 60 * 1000,
    },
  ],
};

/* jsdom in this runner has no Storage; the page reads per-user intro state
   from window.localStorage, so each test gets a fresh in-memory shim. */
function memoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

beforeEach(() => {
  setUnreadCount(0);
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
  get.mockReset();
  get.mockImplementation((url) => {
    if (url === "/stats/cockpit") return Promise.resolve({ data: COCKPIT });
    if (url === "/user/scratchpad") return Promise.resolve({ data: SCRATCHPAD });
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });
});

const renderHome = () =>
  render(
    <MemoryRouter>
      <Home firstName="Ada" user={{ id: "u1", name: "Ada One" }} />
    </MemoryRouter>,
  );

describe("Home router", () => {
  it("opens with a personalized greeting and the working-on question", async () => {
    renderHome();
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveClass("v2-hub-greeting");
    expect(heading.textContent).toContain("Ada");
    expect(heading.textContent).not.toMatch(/\{name\}|undefined|null/);
    expect(heading.textContent).not.toMatch(/^\w+day, \w+ \d{1,2}$/);
    expect(screen.getByText("What are we working on today?")).toBeInTheDocument();

    await screen.findByRole("link", { name: "Needs your review, 1" });

    // A later re-render (the queue filter) must not reroll the greeting.
    const before = heading.textContent;
    fireEvent.click(screen.getByLabelText("Show Drafts"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(before);
  });

  it("asks for the cockpit and drafts once and routes each queue to its surface", async () => {
    const { container } = renderHome();
    const review = await screen.findByRole("link", { name: "Needs your review, 1" });
    const feedback = screen.getByRole("link", { name: "Feedback received, 1" });
    const drafts = screen.getByRole("link", { name: "Drafts, 1" });
    const exams = screen.getByRole("link", { name: "Exams, 1" });

    expect(get.mock.calls.filter(([url]) => url === "/stats/cockpit")).toHaveLength(1);
    expect(get.mock.calls.filter(([url]) => url === "/user/scratchpad")).toHaveLength(1);
    expect(review).toHaveAttribute("href", "/review");
    expect(feedback).toHaveAttribute("href", "/profile");
    expect(drafts).toHaveAttribute("href", "/drafts");
    expect(exams).toHaveAttribute("href", "/exams");

    expect(screen.getByRole("link", { name: /P-231/ })).toHaveAttribute("href", "/review/p2");
    expect(screen.getByRole("link", { name: /P-1042/ })).toHaveAttribute(
      "href",
      "/problem/p1",
    );
    expect(screen.getByRole("link", { name: /Problem ideas/ })).toHaveAttribute(
      "href",
      "/drafts/d1",
    );
    expect(screen.getByRole("link", { name: /Spring Open 2026/ })).toHaveAttribute(
      "href",
      "/exams/exam-1",
    );
    expect(screen.getByText(/2 open/)).toBeInTheDocument();
    expect(screen.getByText(/6 of 10 placed/)).toBeInTheDocument();
    // The section already says Drafts/Exams; rows do not repeat the type.
    expect(screen.queryByText("DRAFT")).toBeNull();
    expect(screen.queryByText("EXAM")).toBeNull();

    // One ELO per problem, even when the problem carries several topics: the
    // meta line never grows a tag chip and stays in its fixed slot.
    const elo = [...container.querySelectorAll(".v2-hub-row__elo")].map((node) =>
      node.textContent.replace(/\s+/g, " ").trim(),
    );
    expect(elo).toEqual(["ELO 1,685", "ELO 1,742"]);
    expect(container.querySelector(".v2-hub-row__tag")).toBeNull();
    expect(screen.queryByText("Geometry")).toBeNull();
  });

  it("loads inside the queues instead of painting four cards over empty sections", async () => {
    get.mockImplementation((url) => {
      if (url === "/stats/cockpit") return new Promise(() => {});
      if (url === "/user/scratchpad") return Promise.resolve({ data: SCRATCHPAD });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    const { container } = renderHome();

    await waitFor(
      () => {
        expect(container.querySelector(".v2-hub-skel-row")).toBeTruthy();
      },
      { timeout: 2000 },
    );
    expect(container.querySelector(".v2-skel-card-grid")).toBeNull();
    // No queue claims zero or "nothing here" before the cockpit answers.
    expect(screen.queryByText("Nothing is waiting for your review.")).toBeNull();
    expect(screen.queryByText("No feedback yet.")).toBeNull();
    expect(screen.getByRole("link", { name: "Needs your review" })).toBeTruthy();
  });

  it("lets a long queue statement end in an ellipsis instead of a cut word", async () => {
    renderHome();
    await screen.findByRole("link", { name: /P-231/ });

    // KaTeX wraps the statement in block divs; a block child is clipped by
    // the row rather than ellipsized, which reads as a broken word.
    const cssPath = existsSync(resolve(process.cwd(), "client/src/v2/pages/Home.css"))
      ? resolve(process.cwd(), "client/src/v2/pages/Home.css")
      : resolve(process.cwd(), "src/v2/pages/Home.css");
    const css = readFileSync(cssPath, "utf8");
    expect(css).toContain(".v2-hub-row__title .latex-block");
    expect(css).toContain("display: inline !important;");
  });
  it("keeps a 4px gap between queue rows and section headers", () => {
    const cssPath = existsSync(resolve(process.cwd(), "client/src/v2/pages/Home.css"))
      ? resolve(process.cwd(), "client/src/v2/pages/Home.css")
      : resolve(process.cwd(), "src/v2/pages/Home.css");
    const css = readFileSync(cssPath, "utf8");
    const rows = css.match(/\.v2-hub-rows\s*\{([^}]*)\}/)?.[1] || "";
    const group = css.match(/\.v2-hub-group\s*\{([^}]*)\}/)?.[1] || "";
    expect(rows).toMatch(/display:\s*flex;/);
    expect(rows).toMatch(/flex-direction:\s*column;/);
    expect(rows).toMatch(/gap:\s*4px;/);
    expect(group).toMatch(/gap:\s*4px;/);
  });

  it("gives the statement the flexible column at tablet and phone widths", () => {
    const cssPath = existsSync(resolve(process.cwd(), "client/src/v2/pages/Home.css"))
      ? resolve(process.cwd(), "client/src/v2/pages/Home.css")
      : resolve(process.cwd(), "src/v2/pages/Home.css");
    const css = readFileSync(cssPath, "utf8");
    const root = postcss.parse(css);
    const ruleIn = (width, selector) => {
      const matches = [];
      root.walkAtRules("media", (at) => {
        if (at.params.replace(/\s+/g, " ").trim() !== `(max-width: ${width}px)`) return;
        at.walkRules((rule) => {
          if (rule.selector.replace(/\s+/g, " ").trim() === selector) {
            matches.push(rule.toString());
          }
        });
      });
      return matches.join("\n");
    };

    // The dot is never painted, so it must not reserve a grid column. If it
    // does, the code takes the dot slot, the title is confined to the 52px
    // code slot, and the meta cluster absorbs the flexible column as a blank
    // gap between the statement and its age.
    expect(ruleIn(720, ".v2-hub-row")).toMatch(
      /grid-template-columns:\s*minmax\(0,\s*1fr\) auto/,
    );
    expect(ruleIn(720, ".v2-hub-row.has-code")).toMatch(
      /grid-template-columns:\s*52px minmax\(0,\s*1fr\) auto/,
    );
    expect(ruleIn(440, ".v2-hub-row, .v2-hub-row.has-code")).toMatch(
      /grid-template-columns:\s*minmax\(0,\s*1fr\) auto/,
    );
    expect(css).not.toMatch(/grid-template-columns:\s*12px/);
  });

  it("links an author name to their profile without losing the row destination", async () => {
    renderHome();
    await screen.findByRole("link", { name: /P-231/ });

    const author = screen.getByRole("link", { name: "Sam" });
    expect(author).toHaveAttribute("href", "/users/u-sam");
    // The author link is its own anchor, never nested in the row link.
    expect(author.closest("a")).toBe(author);
    expect(screen.getByRole("link", { name: /P-231/ })).toHaveAttribute("href", "/review/p2");

    const reviewer = screen.getByRole("link", { name: "Dana" });
    expect(reviewer).toHaveAttribute("href", "/users/u-dana");
  });
  it("renders problem queue statements as KaTeX instead of stripped plaintext", async () => {
    const { container } = renderHome();
    await screen.findByRole("link", { name: /P-1042/ });

    // The row-wide link is stretched behind the content, so the statement
    // sits beside it rather than inside it.
    const titleIn = (href) =>
      container
        .querySelector(`a[href="${href}"]`)
        ?.closest(".v2-hub-row")
        ?.querySelector(".v2-hub-row__title");
    const reviewTitle = titleIn("/review/p2");
    const feedbackTitle = titleIn("/problem/p1");

    expect(reviewTitle.querySelector(".katex")).not.toBeNull();
    expect(feedbackTitle.querySelector(".katex")).not.toBeNull();

    // KaTeX keeps the original TeX in its hidden MathML annotation. The
    // visible layer must show the rendered glyph, not the source command.
    const visibleMath = reviewTitle.querySelector(".katex-html");
    expect(visibleMath).not.toBeNull();
    expect(visibleMath.textContent).not.toContain("$");
    expect(visibleMath.textContent).not.toContain("\\triangle");
  });

  it("puts Dashboard title and New Problem in the top bar header, and greeting and filter in the masthead", async () => {
    const { container } = renderHome();
    const link = await screen.findByRole("link", { name: /New Problem/i });
    const filter = screen.getByLabelText("Filter queues");
    const heading = screen.getByRole("heading", { level: 1 });
    const sub = screen.getByText("What are we working on today?");
    const masthead = container.querySelector(".v2-hub-masthead");

    expect(link).toHaveAttribute("href", "/write");
    expect(container.querySelector(".v2-hdr")).not.toBeNull();
    expect(container.querySelector(".v2-crumb b").textContent).toBe("Dashboard");
    expect(container.querySelector(".v2-hdr .r").contains(link)).toBe(true);
    expect(Array.from(masthead.children)).toEqual([
      heading,
      sub,
      filter.closest(".v2-hub-filter"),
    ]);
    expect(filter).not.toHaveTextContent("Filters");
    expect(container.querySelector(".v2-hub-bar")).toBeNull();
  });

  it("has no widget canvas, customize controls, streaks, inbox or needs-a-fix label", async () => {
    const { container } = renderHome();
    await screen.findByRole("link", { name: "Needs your review, 1" });

    expect(screen.queryByText(/customize/i)).toBeNull();
    expect(screen.queryByText(/add widget/i)).toBeNull();
    expect(screen.queryByText(/streak/i)).toBeNull();
    expect(screen.queryByText(/inbox/i)).toBeNull();
    expect(screen.getByLabelText("Filter queues")).toBeInTheDocument();
    expect(screen.queryByText("Needs a fix")).toBeNull();
    expect(screen.queryByText(/exams open/i)).toBeNull();
    expect(container.querySelector(".v2-wcol, .v2-desk__customize, .v2-strip")).toBeNull();
    expect(screen.getByRole("link", { name: "Feedback received, 1" })).toBeInTheDocument();
  });

  it("opens the filter in place and dismisses it outside or with Escape", async () => {
    renderHome();
    await screen.findByRole("link", { name: "Drafts, 1" });
    const filter = screen.getByLabelText("Filter queues");
    const details = filter.closest("details");

    expect(filter).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(filter);
    expect(filter).toHaveAttribute("aria-expanded", "true");
    expect(details).toHaveAttribute("open");

    fireEvent.pointerDown(screen.getByRole("heading", { level: 1 }));
    expect(filter).toHaveAttribute("aria-expanded", "false");
    expect(details).not.toHaveAttribute("open");

    fireEvent.click(filter);
    expect(details).toHaveAttribute("open");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(filter).toHaveAttribute("aria-expanded", "false");
    expect(details).not.toHaveAttribute("open");
    expect(filter).toHaveFocus();
  });

  it("uses the one filter to hide a queue and restores it with Show all", async () => {
    renderHome();
    await screen.findByRole("link", { name: "Drafts, 1" });
    const filter = screen.getByLabelText("Filter queues");

    fireEvent.click(screen.getByLabelText("Show Drafts"));
    expect(screen.queryByRole("link", { name: "Drafts, 1" })).toBeNull();
    expect(screen.queryByText("Problem ideas")).toBeNull();
    expect(filter).toHaveClass("is-active");

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByRole("link", { name: "Drafts, 1" })).toBeInTheDocument();
    expect(screen.getByText("Problem ideas")).toBeInTheDocument();
    expect(filter).not.toHaveClass("is-active");
  });

  it("renders the working-on line as static text that cannot navigate", async () => {
    setUnreadCount(4);
    renderHome();
    await screen.findByRole("link", { name: "Needs your review, 1" });

    const line = screen.getByText("What are we working on today?");
    expect(line.tagName).toBe("P");
    expect(line.closest("a, button, [role='link']")).toBeNull();
    expect(line.querySelector("a, button")).toBeNull();
    expect(line).not.toHaveAttribute("tabindex");
    expect(screen.queryByRole("link", { name: /unread in Inbox/i })).toBeNull();
  });

  it("folds a queue away from its own header and opens it again", async () => {
    renderHome();
    await screen.findByRole("link", { name: "Drafts, 1" });
    expect(screen.getByText("Problem ideas")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Collapse Drafts" }));
    expect(screen.queryByText("Problem ideas")).toBeNull();
    expect(screen.getByRole("button", { name: "Expand Drafts" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    // The header link survives the fold and still owns its destination.
    expect(screen.getByRole("link", { name: "Drafts, 1" })).toHaveAttribute(
      "href",
      "/drafts",
    );

    fireEvent.click(screen.getByRole("button", { name: "Expand Drafts" }));
    expect(screen.getByText("Problem ideas")).toBeInTheDocument();
  });

  it("previews five rows and reveals the rest with Show more", async () => {
    const reviewQueue = Array.from({ length: 7 }, (_, index) => ({
      id: `r${index}`,
      displayId: `R-${index}`,
      latex: `Queued problem ${index}`,
      authorName: "Sam",
      createdAt: new Date(Date.now() - index * 60 * 1000).toISOString(),
    }));
    get.mockImplementation((url) => {
      if (url === "/stats/cockpit") {
        return Promise.resolve({ data: { ...COCKPIT, reviewQueue, recentActivity: [] } });
      }
      if (url === "/user/scratchpad") return Promise.resolve({ data: SCRATCHPAD });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    renderHome();
    const group = await screen.findByRole("region", { name: "Needs your review, 7" });
    expect(group.querySelectorAll(".v2-hub-row")).toHaveLength(5);
    expect(group.querySelector(".v2-hub-row .v2-hub-row__hit")).toHaveAttribute(
      "href",
      "/review/r0",
    );
    expect(
      group.querySelectorAll(".v2-hub-row")[4].querySelector(".v2-hub-row__hit"),
    ).toHaveAttribute("href", "/review/r4");
    expect(screen.queryByText("Queued problem 5")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(group.querySelectorAll(".v2-hub-row")).toHaveLength(7);
    expect(
      group.querySelectorAll(".v2-hub-row")[6].querySelector(".v2-hub-row__hit"),
    ).toHaveAttribute("href", "/review/r6");
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(group.querySelectorAll(".v2-hub-row")).toHaveLength(5);
    expect(screen.queryByText("Queued problem 5")).toBeNull();
  });

  it("lists all six sections in the filter and moves them in place", async () => {
    const { container } = renderHome();
    await screen.findByRole("link", { name: "Needs your review, 1" });
    const titles = () =>
      [...container.querySelectorAll(".v2-hub-group__title")].map((node) => node.textContent);

    expect(titles()).toEqual([
      "Needs your review",
      "Feedback received",
      "Drafts",
      "Exams",
      "Recent activity",
      "History",
    ]);
    for (const label of [
      "Needs your review",
      "Feedback received",
      "Drafts",
      "Exams",
      "Recent activity",
      "History",
    ]) {
      expect(screen.getByLabelText(`Show ${label}`)).toBeInTheDocument();
    }

    const grip = screen.getByRole("button", {
      name: "Reorder Drafts from queue settings",
    });
    expect(grip).toHaveAttribute("draggable", "true");
    expect(
      screen.getByRole("button", { name: "Reorder Drafts section" }),
    ).toHaveAttribute("draggable", "true");
    fireEvent.keyDown(grip, { key: "ArrowUp" });
    expect(titles()).toEqual([
      "Needs your review",
      "Drafts",
      "Feedback received",
      "Exams",
      "Recent activity",
      "History",
    ]);
    expect(
      JSON.parse(window.localStorage.getItem("prose:home-sections:v1:u1")).order.slice(0, 2),
    ).toEqual(["review", "drafts"]);

    fireEvent.click(screen.getByRole("button", { name: "Reset order" }));
    expect(titles()).toEqual([
      "Needs your review",
      "Feedback received",
      "Drafts",
      "Exams",
      "Recent activity",
      "History",
    ]);
  });

  it("reorders by dragging either a queue grip or a colored bar", async () => {
    const { container } = renderHome();
    await screen.findByRole("link", { name: "Needs your review, 1" });
    const titles = () =>
      [...container.querySelectorAll(".v2-hub-group__title")].map((node) => node.textContent);
    const rect = {
      top: 0,
      height: 32,
      bottom: 32,
      left: 0,
      right: 120,
      width: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
    const transfer = { effectAllowed: "none", setData: vi.fn() };
    // jsdom has no DragEvent, and a plain Event drops clientY. A MouseEvent of
    // type dragover keeps the pointer position that chooses before/after.
    const hoverAt = (element, clientY) =>
      fireEvent(
        element,
        new window.MouseEvent("dragover", { bubbles: true, cancelable: true, clientY }),
      );

    const feedbackItem = screen.getByLabelText("Show Feedback received").closest(
      ".v2-hub-filter__item",
    );
    feedbackItem.getBoundingClientRect = () => rect;
    const menuGrip = screen.getByRole("button", {
      name: "Reorder Drafts from queue settings",
    });
    fireEvent.dragStart(menuGrip, { dataTransfer: transfer });
    hoverAt(feedbackItem, 4);
    expect(titles()).toEqual([
      "Needs your review",
      "Drafts",
      "Feedback received",
      "Exams",
      "Recent activity",
      "History",
    ]);
    fireEvent.dragEnd(menuGrip, { dataTransfer: transfer });

    fireEvent.click(screen.getByRole("button", { name: "Reset order" }));

    const examsItem = screen.getByLabelText("Show Exams").closest(".v2-hub-filter__item");
    examsItem.getBoundingClientRect = () => rect;
    fireEvent.dragStart(menuGrip, { dataTransfer: transfer });
    hoverAt(examsItem, 4);
    expect(titles()).toEqual([
      "Needs your review",
      "Feedback received",
      "Drafts",
      "Exams",
      "Recent activity",
      "History",
    ]);

    hoverAt(examsItem, 28);
    expect(titles()).toEqual([
      "Needs your review",
      "Feedback received",
      "Exams",
      "Drafts",
      "Recent activity",
      "History",
    ]);
    fireEvent.dragEnd(menuGrip, { dataTransfer: transfer });
    fireEvent.click(screen.getByRole("button", { name: "Reset order" }));
    const feedbackHeader = container.querySelector(
      '.v2-hub-group[data-tone="feedback"] .v2-hub-group__hd',
    );
    const draftsHeader = container.querySelector(
      '.v2-hub-group[data-tone="drafts"] .v2-hub-group__hd',
    );
    feedbackHeader.getBoundingClientRect = () => rect;
    fireEvent.dragStart(draftsHeader, { dataTransfer: transfer });
    hoverAt(feedbackHeader, 4);
    expect(titles()).toEqual([
      "Needs your review",
      "Drafts",
      "Feedback received",
      "Exams",
      "Recent activity",
      "History",
    ]);
    expect(transfer.setData).toHaveBeenCalledWith("text/plain", "drafts");
    fireEvent.dragEnd(draftsHeader, { dataTransfer: transfer });
  });

  it("previews the whole row, not just the grip, while dragging a queue", async () => {
    const { container } = renderHome();
    await screen.findByRole("link", { name: "Needs your review, 1" });
    const rect = {
      top: 0,
      height: 32,
      bottom: 32,
      left: 0,
      right: 120,
      width: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
    const transfer = {
      effectAllowed: "none",
      setData: vi.fn(),
      setDragImage: vi.fn(),
    };

    const draftsItem = screen
      .getByLabelText("Show Drafts")
      .closest(".v2-hub-filter__item");
    draftsItem.getBoundingClientRect = () => rect;
    const menuGrip = screen.getByRole("button", {
      name: "Reorder Drafts from queue settings",
    });
    fireEvent.dragStart(menuGrip, { dataTransfer: transfer });
    expect(transfer.setDragImage).toHaveBeenCalledTimes(1);
    expect(transfer.setDragImage.mock.calls[0][0]).toBe(draftsItem);
    fireEvent.dragEnd(menuGrip, { dataTransfer: transfer });

    const draftsHeader = container.querySelector(
      '.v2-hub-group[data-tone="drafts"] .v2-hub-group__hd',
    );
    draftsHeader.getBoundingClientRect = () => rect;
    transfer.setDragImage.mockClear();
    fireEvent.dragStart(draftsHeader, { dataTransfer: transfer });
    expect(transfer.setDragImage).toHaveBeenCalledTimes(1);
    expect(transfer.setDragImage.mock.calls[0][0]).toBe(draftsHeader);
    fireEvent.dragEnd(draftsHeader, { dataTransfer: transfer });
  });

  it("previews five recent activity rows and reveals the rest", async () => {
    renderHome();
    const group = await screen.findByRole("region", { name: "Recent activity, 7" });

    expect(group.querySelectorAll(".v2-hub-row")).toHaveLength(5);
    expect(screen.queryByText("Activity item 5")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(group.querySelectorAll(".v2-hub-row")).toHaveLength(7);
    expect(screen.getByText("Activity item 6")).toBeInTheDocument();
    expect(
      screen
        .getByText("Activity item 6")
        .closest(".v2-hub-row")
        .querySelector(".v2-hub-row__hit"),
    ).toHaveAttribute("href", "/problem/a6");
  });

  it("paints the dashboard without an entrance animation", async () => {
    const view = renderHome();
    const hub = view.container.querySelector(".v2-hub");
    expect(hub).not.toHaveAttribute("data-intro");
    expect(hub).not.toHaveClass("in");
    await screen.findByRole("region", { name: /Needs your review/ });
  });

  it("keeps a queue's bar when it has nothing and says so", async () => {
    get.mockImplementation((url) => {
      if (url === "/stats/cockpit") {
        return Promise.resolve({
          data: {
            ...COCKPIT,
            needsReview: [],
            attention: { ...COCKPIT.attention, assembling: [] },
          },
        });
      }
      if (url === "/user/scratchpad") return Promise.resolve({ data: SCRATCHPAD });
      return Promise.reject(new Error("Unexpected URL"));
    });

    renderHome();
    await screen.findByRole("link", { name: "Needs your review, 1" });

    expect(screen.getByRole("link", { name: "Feedback received, 0" })).toBeInTheDocument();
    const emptyFeedback = screen.getByText("No feedback yet.");
    expect(emptyFeedback).toBeInTheDocument();
    expect(emptyFeedback).toHaveClass("v2-hub-group__empty");
    expect(screen.getByRole("link", { name: "Exams, 0" })).toBeInTheDocument();
    expect(screen.getByText("No exams are being assembled.")).toBeInTheDocument();
    expect(screen.queryByText("Spring Open 2026")).toBeNull();
  });

  it("puts a pending test-solve in Exams as a task", async () => {
    get.mockImplementation((url) => {
      if (url === "/stats/cockpit") {
        return Promise.resolve({
          data: {
            ...COCKPIT,
            attention: { ...COCKPIT.attention, assembling: [] },
            testsolveInvites: [
              {
                id: "invite-1",
                examId: "exam-2",
                examName: "Demo 2026 — Review Run",
                timeLimit: 45,
                password: "demo",
                createdAt: new Date().toISOString(),
              },
            ],
          },
        });
      }
      if (url === "/user/scratchpad") return Promise.resolve({ data: SCRATCHPAD });
      return Promise.reject(new Error("Unexpected URL"));
    });

    renderHome();
    const todo = await screen.findByRole("link", { name: "Demo 2026 — Review Run" });
    expect(todo).toHaveAttribute("href", "/exams/exam-2/testsolve");
    expect(screen.getByRole("link", { name: "Exams, 1" })).toBeInTheDocument();
    expect(screen.getByText("Test-solve · 45 min · Password demo")).toBeInTheDocument();
  });

  it("keeps the greeting when the cockpit fails and can retry", async () => {
    get.mockImplementation((url) => {
      if (url === "/stats/cockpit") return Promise.reject(new Error("network down"));
      if (url === "/user/scratchpad") return Promise.resolve({ data: SCRATCHPAD });
      return Promise.reject(new Error("Unexpected URL"));
    });

    renderHome();
    expect(await screen.findByRole("alert")).toHaveTextContent(/network down/i);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Ada");
    expect(screen.getByText("What are we working on today?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(4));
  });

  it("shows the onboarding guide with demo and quick-start links when workspace is empty", async () => {
    get.mockImplementation((url) => {
      if (url === "/stats/cockpit") {
        return Promise.resolve({
          data: {
            needsReview: [],
            feedbackReceived: [],
            attention: { needsWork: [], assembling: [] },
            history: [],
          },
        });
      }
      if (url === "/user/scratchpad") return Promise.resolve({ data: [] });
      return Promise.reject(new Error("Unexpected URL"));
    });

    renderHome();
    const guide = await screen.findByRole("region", { name: "Getting started" });
    expect(guide).toBeInTheDocument();
    expect(screen.getByText("Welcome to PROSE")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Launch Demo Workspace/i })).toHaveAttribute("href", "/demo");
    expect(screen.getByRole("link", { name: /Write a Problem/i })).toHaveAttribute("href", "/write");
    expect(screen.getByRole("link", { name: /Assemble an Exam/i })).toHaveAttribute("href", "/exams/new");
  });
});
