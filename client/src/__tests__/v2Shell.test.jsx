// @vitest-environment jsdom
//
// Shell behaviour (WS2): the rail flyout opens, ⌘K opens the shortcuts sheet,
// and the sidebar keeps 14px icons.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import React, { useEffect } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useParams } from "react-router-dom";

const { get } = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: [] })),
}));

vi.mock("../utils/api.js", () => ({ default: { get, put: vi.fn() } }));
vi.mock("../v2/shell/AccountMenu.jsx", () => ({
  default: () => <div data-testid="account" />,
}));
vi.mock("../components/GlobalChatDrawer.jsx", () => ({ default: () => null }));

import Shell from "../v2/shell/Shell.jsx";
import Sidebar from "../v2/shell/Sidebar.jsx";

expect.extend(jestDomMatchers);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: [] });
  window.localStorage?.clear();
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
});

function withRouter(ui) {
  return (
    <MemoryRouter initialEntries={["/home"]}>
      <Routes>
        <Route element={ui}>
          <Route path="*" element={<div>page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe("Shell shortcuts", () => {
  it("remounts a page when the pathname changes, so it cannot show the previous id", async () => {
    let mounts = 0;
    function Page() {
      const { id } = useParams();
      useEffect(() => {
        mounts += 1;
      }, []);
      return <div>{id}</div>;
    }

    render(
      <MemoryRouter initialEntries={["/one"]}>
        <Link to="/two">Go to two</Link>
        <Routes>
          <Route element={<Shell user={{ name: "Ada" }} ratingLabel="1200" />}>
            <Route path=":id" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("one")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Go to two" }));

    expect(await screen.findByText("two")).toBeInTheDocument();
    expect(mounts).toBe(2);
  });

  it("moves keyboard focus to the page from the skip link", () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const skip = screen.getByRole("link", { name: "Skip to content" });
    const main = container.querySelector("main.v2-panel");
    expect(skip).toHaveAttribute("href", "#v2-main-content");
    expect(main).toHaveAttribute("id", "v2-main-content");

    fireEvent.click(skip);
    expect(document.activeElement).toBe(main);
  });

  it("opens search with ⌘K", async () => {
    render(withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />));
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(
      await screen.findByRole("dialog", { name: "Search" }),
    ).toBeInTheDocument();
    // Let the modal focus effect attach before sending Escape: under the full
    // parallel suite the lazy dialog can paint a frame before that effect.
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Search" })).toHaveFocus(),
    );
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Search" }),
      ).toBeNull(),
    );
  });

  it("mounts no product tour into the workspace", () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    expect(container.querySelector(".v2-tour-tip, .v2-tour-spot")).toBeNull();
    expect(document.querySelector(".v2-tour-tip, .v2-tour-spot")).toBeNull();
    expect(screen.queryByText("Your workspace lives here")).toBeNull();
  });

  it("toggles the sidebar with [ and ignores typing targets", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    expect(app).toHaveAttribute("data-collapsed", "0");

    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "0"));

    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "[" });
    expect(app).toHaveAttribute("data-collapsed", "1");
    input.remove();
  });

  it("toggles the sidebar with ⌘B and ignores typing targets or prevented events", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    expect(app).toHaveAttribute("data-collapsed", "0");

    fireEvent.keyDown(window, { key: "b", metaKey: true });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "0"));

    // In a typing target (like an input or editor)
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "b", metaKey: true });
    expect(app).toHaveAttribute("data-collapsed", "0");
    input.remove();

    // In a CodeMirror content area
    const cm = document.createElement("div");
    cm.className = "cm-content";
    cm.contentEditable = "true";
    document.body.appendChild(cm);
    fireEvent.keyDown(cm, { key: "b", metaKey: true });
    expect(app).toHaveAttribute("data-collapsed", "0");
    cm.remove();

    // When default is prevented (e.g. CodeMirror handled it)
    const ev = new KeyboardEvent("keydown", { key: "b", metaKey: true, cancelable: true });
    ev.preventDefault();
    window.dispatchEvent(ev);
    expect(app).toHaveAttribute("data-collapsed", "0");
  });

  it("keeps the collapse control out of the expanded sidebar", () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const side = container.querySelector(".v2-side");
    /* One fixed control owns folding; the brand row is only the workspace
       name and (when folded) the search glyph. */
    expect(side.querySelector(".v2-brand__collapse")).toBeNull();
    expect(side.querySelector('[aria-label="Collapse sidebar"]')).toBeNull();
    expect(container.querySelector(".v2-rail-toggle")).toBeNull();
    expect(container.querySelector(".v2-app")).toHaveAttribute("data-collapsed", "0");
  });

  it("renders a clean sidebar search bar without shortcut tooltips or badges", () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const searchBar = container.querySelector(".v2-sidebar-search-bar");
    expect(searchBar).not.toBeNull();
    expect(searchBar.getAttribute("title")).toBeNull();
    expect(searchBar.textContent).toContain("Search...");
    expect(searchBar.textContent).not.toContain("⌘K");
    expect(searchBar.querySelector("kbd")).toBeNull();
  });

  it("keeps the status bar for page actions", () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const bar = container.querySelector(".v2-statusbar");
    expect(bar).not.toBeNull();
    expect(bar.querySelector(".v2-statusbar__page")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "History" })).toBeNull();
    expect(container.querySelector("main.v2-panel .v2-fl")).toBeNull();
  });

  it("folds from the separator and restores from the collapsed edge", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    const separator = screen.getByRole("separator", {
      name: "Resize sidebar",
    });

    // A press with no travel is a click on the hairline, not a 0px drag.
    fireEvent.pointerDown(separator, {
      button: 0,
      clientX: 244,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.pointerUp(window, { clientX: 244, clientY: 300, pointerId: 1 });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    const zone = container.querySelector(".v2-side-peek-zone");
    expect(zone).not.toBeNull();
    fireEvent.click(zone);
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "0"));
  });

  it("never folds the rail from a blank wall click", () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    const side = container.querySelector(".v2-side");

    fireEvent.click(side);
    expect(app).toHaveAttribute("data-collapsed", "0");

    fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
    expect(app).toHaveAttribute("data-collapsed", "0");
  });

  it("keeps the peek on the rail and its icon, and closes off either one", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    const side = container.querySelector(".v2-side");
    const show = screen.getByRole("button", { name: "Show sidebar" });
    const zone = container.querySelector(".v2-side-peek-zone");
    fireEvent.pointerOver(zone);
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "1"));

    // The sheet, including its empty space: the peek stays.
    fireEvent.pointerMove(side, {
      clientX: 120,
      clientY: 400,
      pointerType: "mouse",
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(app).toHaveAttribute("data-peek", "1");

    // The icon that opened it: still inside.
    fireEvent.pointerMove(show, {
      clientX: 20,
      clientY: 30,
      pointerType: "mouse",
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(app).toHaveAttribute("data-peek", "1");

    // The sheet runs full height from top: 0 to bottom: 0, eliminating the bridge hack.
    fireEvent.pointerMove(side, {
      clientX: 40,
      clientY: 50,
      pointerType: "mouse",
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(app).toHaveAttribute("data-peek-leaving", "0");

    // A click on the rail's empty space is not a close gesture either.
    fireEvent.click(side);
    expect(app).toHaveAttribute("data-peek", "1");
    expect(app).toHaveAttribute("data-collapsed", "1");

    // Right of the icon, in the header band: outside, so it retracts.
    fireEvent.pointerMove(document.body, {
      clientX: 120,
      clientY: 20,
      pointerType: "mouse",
    });
    await waitFor(
      () => expect(app).toHaveAttribute("data-peek-leaving", "1"),
      { timeout: 800 },
    );
  });

  it("keeps an undimmed click-catcher under an open peek and closes from it", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    fireEvent.pointerOver(container.querySelector(".v2-side-peek-zone"));
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "1"));

    const scrim = screen.getByRole("button", { name: "Close sidebar" });
    expect(scrim).toHaveClass("v2-side-peek-scrim");
    fireEvent.click(scrim);
    await waitFor(() =>
      expect(app).toHaveAttribute("data-peek-leaving", "1"),
    );
  });

  it("opens the peek when the collapsed toggle is hovered", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));
    const show = screen.getByRole("button", { name: "Show sidebar" });
    fireEvent.pointerOver(show);
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "1"));
  });

  it("cancels a queued peek when the pointer leaves the page", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    fireEvent.pointerOver(container.querySelector(".v2-side-peek-zone"));
    fireEvent.pointerOut(document.body, {
      pointerType: "mouse",
      relatedTarget: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(app).toHaveAttribute("data-peek", "0");
    expect(app).toHaveAttribute("data-collapsed", "1");
  });

  it("retracts an open peek when the pointer leaves the page", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    fireEvent.pointerOver(container.querySelector(".v2-side-peek-zone"));
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "1"), {
      timeout: 1000,
    });
    fireEvent.pointerOut(document.body, {
      pointerType: "mouse",
      relatedTarget: null,
    });
    await waitFor(
      () => expect(app).toHaveAttribute("data-peek-leaving", "1"),
      { timeout: 800 },
    );
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "0"), {
      timeout: 1200,
    });
  });

  it("resizes the hovered sheet without pinning the collapsed rail", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    fireEvent.pointerOver(container.querySelector(".v2-side-peek-zone"));
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "1"));
    const separator = screen.getByRole("separator", {
      name: "Resize sidebar",
    });

    fireEvent.pointerDown(separator, {
      button: 0,
      clientX: 244,
      clientY: 300,
      pointerId: 2,
    });
    fireEvent.pointerMove(separator, {
      clientX: 232,
      clientY: 300,
      pointerId: 2,
    });
    expect(app.style.getPropertyValue("--side")).toBe("232px");
    fireEvent.pointerUp(separator, {
      clientX: 232,
      clientY: 300,
      pointerId: 2,
    });

    await waitFor(() =>
      expect(document.body.classList.contains("v2-side-resizing")).toBe(false),
    );
    expect(app).toHaveAttribute("data-collapsed", "1");
    expect(app).toHaveAttribute("data-peek", "1");
    expect(app.style.getPropertyValue("--side")).toBe("232px");
    expect(separator).toHaveAttribute("aria-valuenow", "232");
  });

  it("peeks the collapsed rail from the edge and pins it with [", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    const zone = container.querySelector(".v2-side-peek-zone");
    expect(zone).not.toBeNull();
    fireEvent.pointerOver(zone);
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "1"));
    expect(container.querySelector(".v2-side .v2-brand__search")).not.toBeNull();
    expect(container.querySelector(".v2-side-peek-scrim")).not.toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(app).toHaveAttribute("data-peek-leaving", "1"),
    );

    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "0"));
    expect(app).toHaveAttribute("data-peek", "0");
  });

  it("pins an open peek through its own handoff instead of resetting it", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    fireEvent.pointerOver(container.querySelector(".v2-side-peek-zone"));
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "1"));

    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "0"));

    // The peek stays mounted while the card settles into the open rail; the
    // page's left edge is already moving underneath it.
    expect(app).toHaveAttribute("data-peek", "1");
    expect(app).toHaveAttribute("data-peek-pinning", "1");
    expect(container.querySelector(".v2-side-peek-scrim")).not.toBeNull();

    await waitFor(
      () => expect(app).toHaveAttribute("data-peek-pinning", "0"),
      { timeout: 1200 },
    );
    expect(app).toHaveAttribute("data-peek", "0");
    expect(container.querySelector(".v2-side-peek-scrim")).toBeNull();
  });

  it("keeps the separator to a hairline with no floating hint", () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const separator = screen.getByRole("separator", { name: "Resize sidebar" });
    expect(separator.textContent).toBe("");
    expect(container.querySelector(".v2-resize-tip")).toBeNull();
    expect(container.querySelector(".v2-resize-pill")).toBeNull();
    expect(container.querySelector("[role='tooltip']")).toBeNull();

    // The edge is a stylesheet hairline; nothing paints on pointermove.
    fireEvent.pointerMove(separator, { clientX: 244, clientY: 140 });
    expect(separator.style.getPropertyValue("--resize-y")).toBe("");
  });

  it("paints the width into the frame while the hand is still down", () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    const separator = screen.getByRole("separator", { name: "Resize sidebar" });

    fireEvent.pointerDown(separator, {
      button: 0,
      clientX: 244,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.pointerMove(window, { clientX: 232, clientY: 300, pointerId: 1 });

    expect(app.style.getPropertyValue("--side")).toBe("232px");
    expect(separator).toHaveAttribute("aria-valuenow", "232");
    expect(separator).toHaveAttribute("aria-valuetext", "232 pixels");

    fireEvent.pointerUp(window, { clientX: 232, clientY: 300, pointerId: 1 });
  });

  it("folds and unfolds under the same held drag", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    const separator = screen.getByRole("separator", { name: "Resize sidebar" });

    fireEvent.pointerDown(separator, {
      button: 0,
      clientX: 244,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.pointerMove(window, { clientX: 160, clientY: 300, pointerId: 1 });

    // No release: the rail folds while the pointer is still down.
    await waitFor(() =>
      expect(app).toHaveAttribute("data-collapsed", "1"),
    );
    // The gesture is still live, so it can bring the rail back out. The fold
    // plays its own slide, so the drag's easing suppressor is off for the beat.
    expect(document.body.classList.contains("v2-side-resizing")).toBe(false);
    expect(document.body.classList.contains("v2-side-folding")).toBe(false);

    fireEvent.pointerMove(window, { clientX: 232, clientY: 300, pointerId: 1 });
    await waitFor(() =>
      expect(app).toHaveAttribute("data-collapsed", "0"),
    );
    // The edge comes back under the hand, not at the rail's minimum.
    expect(app.style.getPropertyValue("--side")).toBe("232px");
    // The slide owns the next beat; the hand resumes 1:1 once it lands.
    expect(document.body.classList.contains("v2-side-resizing")).toBe(false);
    await waitFor(() =>
      expect(document.body.classList.contains("v2-side-resizing")).toBe(true),
    );

    fireEvent.pointerUp(window, { clientX: 232, clientY: 300, pointerId: 1 });
    await waitFor(() =>
      expect(document.body.classList.contains("v2-side-resizing")).toBe(false),
    );
    expect(app).toHaveAttribute("data-collapsed", "0");
    expect(app.style.getPropertyValue("--side")).toBe("232px");
  });

  it("keeps the fold band on the page after a drag overshoots the widest rail", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    const separator = screen.getByRole("separator", { name: "Resize sidebar" });

    fireEvent.pointerDown(separator, {
      button: 0,
      clientX: 244,
      clientY: 300,
      pointerId: 1,
    });

    // Fold and re-open under the same held drag, then take the hand far past
    // the widest rail while the re-open slide is still playing.
    fireEvent.pointerMove(window, { clientX: 160, clientY: 300, pointerId: 1 });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));
    fireEvent.pointerMove(window, { clientX: 210, clientY: 300, pointerId: 1 });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "0"));
    fireEvent.pointerMove(window, { clientX: 900, clientY: 300, pointerId: 1 });
    await waitFor(() =>
      expect(document.body.classList.contains("v2-side-resizing")).toBe(true),
    );

    // The line is still parked at the widest width. A leftward move far out
    // in the page must not count as crossing the fold band.
    fireEvent.pointerMove(window, { clientX: 700, clientY: 300, pointerId: 1 });
    expect(app).toHaveAttribute("data-collapsed", "0");
    expect(app.style.getPropertyValue("--side")).toBe("244px");

    // The line only starts moving once the hand returns to it.
    fireEvent.pointerMove(window, { clientX: 245, clientY: 300, pointerId: 1 });
    expect(app.style.getPropertyValue("--side")).toBe("244px");
    fireEvent.pointerMove(window, { clientX: 240, clientY: 300, pointerId: 1 });
    expect(app.style.getPropertyValue("--side")).toBe("240px");

    // And the fold still happens where the line itself enters the band.
    fireEvent.pointerMove(window, { clientX: 167, clientY: 300, pointerId: 1 });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    fireEvent.pointerUp(window, { clientX: 167, clientY: 300, pointerId: 1 });
  });

  it("keeps the fold when the hand releases below the minimum", async () => {
    const { container } = render(
      withRouter(<Shell user={{ name: "Ada" }} ratingLabel="1200" />),
    );
    const app = container.querySelector(".v2-app");
    const separator = screen.getByRole("separator", { name: "Resize sidebar" });

    fireEvent.pointerDown(separator, {
      button: 0,
      clientX: 244,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.pointerMove(window, { clientX: 160, clientY: 300, pointerId: 1 });
    await waitFor(() =>
      expect(app).toHaveAttribute("data-collapsed", "1"),
    );

    fireEvent.pointerUp(window, { clientX: 160, clientY: 300, pointerId: 1 });
    await waitFor(() =>
      expect(document.body.classList.contains("v2-side-resizing")).toBe(false),
    );
    expect(app).toHaveAttribute("data-collapsed", "1");

    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() =>
      expect(app).toHaveAttribute("data-collapsed", "0"),
    );
    await waitFor(() =>
      expect(app.style.getPropertyValue("--side")).toBe("244px"),
    );
  });
});

function SidebarHarness() {
  return (
    <Sidebar
      user={{ name: "Ada" }}
      collapsed
      onSearch={() => {}}
    />
  );
}

describe("Sidebar rail", () => {
  it("keeps 16px line icons and labels replaced by tooltips", async () => {
    render(<MemoryRouter>{<SidebarHarness />}</MemoryRouter>);
    const aside = screen.getByLabelText("Workspace");
    for (const link of aside.querySelectorAll(".v2-nav .v2-it")) {
      if (link.getAttribute("aria-label") === "Scout") {
        // The Scout tab keeps its orb mark instead of a line icon.
        expect(link.querySelector(".v2-nav-orb")).toBeTruthy();
      } else {
        expect(link.querySelector("svg")).toHaveAttribute("width", "16");
      }
      // Collapsed labels are hidden, so each icon needs its own tooltip.
      expect(link.getAttribute("title")).toBeTruthy();
    }
    expect(
      screen.getAllByRole("button", { name: /^(Problems|Exams|Team)$/ }),
    ).toHaveLength(3);
  });

  it("has no floating hover-peek menu on the collapsed rail", () => {
    render(<MemoryRouter>{<SidebarHarness />}</MemoryRouter>);
    const aside = screen.getByLabelText("Workspace");
    fireEvent.mouseEnter(aside);
    expect(
      screen.queryByRole("navigation", { name: "Sidebar labels" }),
    ).toBeNull();
  });

  it("keeps a closed section mounted as one collapsible track", () => {
    // This jsdom environment ships without Web Storage, so seed the saved
    // group state directly instead of relying on window.localStorage.
    const store = new Map([
      ["prose:v2-nav-groups", JSON.stringify(["Problems"])],
    ]);
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: (key) => store.delete(key),
        clear: () => store.clear(),
      },
    });
    try {
      render(
        <MemoryRouter>
          <Sidebar user={{ name: "Ada" }} />
        </MemoryRouter>,
      );
      const header = screen.getByRole("button", { name: "Problems" });
      expect(header).toHaveAttribute("aria-expanded", "false");
      const body = header.closest(".v2-nav-sec").querySelector(".v2-grp-body");
      expect(body).toHaveClass("is-closed");
      expect(body).toHaveAttribute("aria-hidden", "true");
      // Rows stay rendered so the track can animate, but leave the a11y tree.
      expect(body.querySelectorAll(".v2-it")).toHaveLength(4);
      expect(
        screen.queryByRole("link", { name: "Problem Inventory" }),
      ).toBeNull();
    } finally {
      delete window.localStorage;
    }
  });

  it("never renders the workspace team code in the shell", () => {
    render(
      <MemoryRouter>
        <Sidebar user={{ name: "Ada", organization: { name: "Riverside", tournamentCode: "PROSE26" } }} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/PROSE26/)).toBeNull();
    expect(screen.queryByText(/Team code/i)).toBeNull();
  });
});
