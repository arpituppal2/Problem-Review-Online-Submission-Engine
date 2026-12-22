// @vitest-environment jsdom
//
// The rail's right-click menu is the discovery surface for pages kept out of
// the sidebar, and Customize sidebar is the one place that decides which
// pages the rail shows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const { get } = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: [] })),
}));

vi.mock("../utils/api.js", () => ({ default: { get, put: vi.fn() } }));
vi.mock("../v2/shell/AccountMenu.jsx", () => ({
  default: () => <div data-testid="account" />,
}));

import Sidebar from "../v2/shell/Sidebar.jsx";
import { setUnreadCount } from "../utils/unreadCount.js";

afterEach(() => {
  cleanup();
  setUnreadCount(0);
});

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: [] });
});

function renderSidebar() {
  return render(
    <MemoryRouter initialEntries={["/home"]}>
      <Sidebar user={{ name: "Ada" }} />
    </MemoryRouter>,
  );
}

function openMenu(container) {
  fireEvent.contextMenu(container.querySelector(".v2-side"), {
    clientX: 24,
    clientY: 180,
  });
  return screen.getByRole("menu", { name: "Sidebar actions" });
}

function openCustomize(container) {
  const menu = openMenu(container);
  fireEvent.click(within(menu).getByRole("menuitem", { name: /Customize sidebar/ }));
  return screen.getByRole("dialog", { name: "Customize sidebar" });
}

describe("sidebar right-click menu", () => {
  it("lists the pages the rail keeps hidden, plus Customize sidebar", () => {
    const { container } = renderSidebar();
    expect(screen.queryByRole("link", { name: "Import problems" })).toBeNull();

    const menu = openMenu(container);
    for (const name of ["My profile", "Import problems", "Hall of Fame"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    expect(
      within(menu).getByRole("menuitem", { name: /Customize sidebar/ }),
    ).toBeInTheDocument();
  });

  it("closes on Escape", () => {
    const { container } = renderSidebar();
    openMenu(container);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Sidebar actions" })).toBeNull();
  });
});

describe("Inbox unread dot", () => {
  it("clears when the shared unread count reaches zero", async () => {
    setUnreadCount(3);
    get.mockImplementation((url) =>
      String(url).includes("/user/notifications")
        ? Promise.resolve({ data: { notifications: [{ id: "n1", isRead: false }], unreadCount: 3 } })
        : Promise.resolve({ data: [] }),
    );

    renderSidebar();
    const inbox = screen.getByRole("link", { name: "Inbox" });
    await waitFor(() => expect(inbox.querySelector(".dot")).not.toBeNull());

    /* What the Inbox page does after it marks the last notification read. */
    act(() => setUnreadCount(0));
    expect(inbox.querySelector(".dot")).toBeNull();
  });

  it("sets the dot on mount from the unread list", async () => {
    get.mockImplementation((url) =>
      String(url).includes("/user/notifications")
        ? Promise.resolve({ data: { notifications: [{ id: "n1", isRead: false }], unreadCount: 1 } })
        : Promise.resolve({ data: [] }),
    );

    renderSidebar();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Inbox" }).querySelector(".dot")).not.toBeNull(),
    );
  });
});

describe("Customize sidebar", () => {
  it("shows every rail page with its current visibility", () => {
    const { container } = renderSidebar();
    openCustomize(container);

    expect(screen.getByLabelText("Inbox visibility")).toHaveValue("always");
    expect(screen.getByLabelText("Dashboard visibility")).toHaveValue("always");
    expect(screen.getByLabelText("Import problems visibility")).toHaveValue("hidden");
    expect(screen.getByLabelText("Hall of Fame visibility")).toHaveValue("hidden");
  });

  it("pinning a hidden page puts it back on the rail and out of the menu", () => {
    const { container } = renderSidebar();
    openCustomize(container);

    fireEvent.change(screen.getByLabelText("Import problems visibility"), {
      target: { value: "always" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.getByRole("link", { name: "Import problems" })).toBeInTheDocument();
    const menu = openMenu(container);
    expect(
      within(menu).queryByRole("menuitem", { name: "Import problems" }),
    ).toBeNull();
  });

  it("hiding a page removes it from the rail and keeps it one right-click away", () => {
    const { container } = renderSidebar();
    openCustomize(container);

    fireEvent.change(screen.getByLabelText("Inbox visibility"), {
      target: { value: "hidden" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("link", { name: "Inbox" })).toBeNull();
    const menu = openMenu(container);
    expect(within(menu).getByRole("menuitem", { name: "Inbox" })).toBeInTheDocument();
  });

  it("treats Show when badged as hidden until the page carries a badge", () => {
    const { container } = renderSidebar();
    openCustomize(container);

    fireEvent.change(screen.getByLabelText("Dashboard visibility"), {
      target: { value: "badged" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Dashboard never carries a badge, so it stays out of the rail.
    expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
  });
});
