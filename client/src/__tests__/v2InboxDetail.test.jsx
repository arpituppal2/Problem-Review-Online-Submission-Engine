// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../utils/api.js", () => ({ default: apiMock }));

vi.mock("../utils/AuthContext.jsx", () => ({
  useAuth: () => ({
    user: { id: "u1", name: "Author Alice", organization: { name: "Org One" } },
  }),
}));

vi.mock("../utils/DemoContext.jsx", () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));

import Inbox from "../v2/pages/Inbox.jsx";

const STALE_PROBLEM = {
  id: "p-stale",
  displayId: "AC-0001",
  latex: "Let $ABC$ be an acute triangle. Find $AT^2$.",
  stage: "Needs Review",
  eloRating: 2356,
  topics: ["Geometry", "Algebra"],
};

const STALE = {
  id: "notif-stale",
  type: "stale_review_prompt",
  title: "AC-0001 needs a review",
  message:
    "[AC-0001] needs a review! Difficulty: [8]. Tags: [Geometry, Algebra]. Please solve it now!",
  isRead: false,
  createdAt: new Date().toISOString(),
  problem: {
    id: "p-stale",
    displayId: "AC-0001",
    stage: "Needs Review",
    eloRating: 1385,
    topics: ["Geometry", "Algebra"],
  },
};

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
}

beforeEach(() => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
  apiMock.get.mockReset();
  apiMock.patch.mockReset();
  apiMock.get.mockImplementation((url) => {
    if (String(url).startsWith("/problems/")) {
      return Promise.resolve({ data: STALE_PROBLEM });
    }
    return Promise.resolve({
      data: {
        notifications: [STALE],
        activeCount: 1,
        unreadCount: 1,
        scopeTotal: 1,
        categoryCounts: { Reviews: 1 },
        hasMore: false,
      },
    });
  });
  apiMock.patch.mockResolvedValue({ data: {} });
});

afterEach(cleanup);

async function openStale() {
  render(
    <MemoryRouter initialEntries={["/inbox"]}>
      <Inbox />
    </MemoryRouter>,
  );
  await waitFor(() => expect(document.querySelector(".v2-inbox-row")).not.toBeNull());
  fireEvent.click(document.querySelector(".v2-inbox-row"));
  await waitFor(() => expect(document.querySelector(".v2-inbox-detail__bar")).not.toBeNull());
}

describe("Inbox notification detail", () => {
  it("keeps the reading-pane breadcrumb inert", async () => {
    await openStale();
    const bar = document.querySelector(".v2-inbox-detail__bar");
    expect(bar).not.toBeNull();
    /* Nothing in the breadcrumb is a link or button: clicking it must not
       close the notification, clear the selection or leave the page. */
    expect(bar.querySelector("a, button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to notifications" })).toBeNull();

    fireEvent.click(bar.querySelector(".v2-inbox-back"));
    fireEvent.click(bar.querySelector(".v2-inbox-crumb-kind"));
    fireEvent.click(bar);

    expect(screen.queryByText("No notification selected")).toBeNull();
    expect(document.querySelector(".v2-inbox-detail__bar")).not.toBeNull();
  });

  it("puts Elo and tags in the metadata rail instead of the review body", async () => {
    await openStale();

    const rail = screen.getByLabelText("Notification metadata");
    expect(within(rail).getByText("1385")).toBeTruthy();
    expect(within(rail).getByText("Elo rating")).toBeTruthy();
    /* Elo is a plain property row, not a boxed stat with its own type scale. */
    const eloRow = within(rail).getByText("Elo rating").closest(".v2-inbox-property");
    expect(eloRow).not.toBeNull();
    expect(eloRow.querySelector(".v2-inbox-property__value").textContent).toBe("1385");
    expect(rail.querySelector(".v2-inbox-stat")).toBeNull();
    /* Status is stated by its word alone; no coloured dot beside it. */
    expect(rail.querySelector(".v2-inbox-status-dot")).toBeNull();
    expect(within(rail).getAllByText("AC-0001").length).toBeGreaterThan(0);
    expect(within(rail).getByText("Geometry").closest(".v2-inbox-tag")).not.toBeNull();
    expect(within(rail).getByText("Algebra").textContent).toBe("Algebra");
    expect(within(rail).getByText("Algebra").closest(".v2-inbox-tag")).not.toBeNull();
    expect(document.querySelector(".v2-inbox-main .v2-inbox-tag")).toBeNull();
    expect(document.body.textContent).not.toContain("Difficulty: [8]");
    expect(document.body.textContent).not.toContain("Tags: [");
  });

  it("shows the Inbox breadcrumb and the Open Problem action in the top bar", async () => {
    await openStale();

    const top = document.querySelector(".v2-inbox-detail__top");
    expect(top).not.toBeNull();
    expect(top.querySelector(".v2-inbox-crumb-current")?.textContent).toBe("AC-0001");
    expect(top.querySelector(".v2-inbox-crumb-kind")?.textContent).toBe("Needs review");

    const open = within(top).getByRole("button", { name: "Open Problem" });
    expect(open.classList.contains("v2-inbox-open")).toBe(true);
  });

  it("keeps the time in the main headline and the statement in the reading column", async () => {
    await openStale();

    const headline = document.querySelector(".v2-inbox-headline");
    expect(headline.querySelector("h2")).not.toBeNull();
    expect(headline.querySelector("time")).not.toBeNull();
    expect(document.querySelector(".v2-inbox-detail__eyebrow")).toBeNull();
    expect(document.querySelector(".v2-inbox-main .v2-inbox-statement")).not.toBeNull();
  });

  it("renders the linked problem statement as the detail body", async () => {
    await openStale();

    const preview = await screen.findByRole("region", { name: "Problem preview" });
    expect(preview.textContent).toContain("Let");
    expect(preview.textContent).toContain("acute triangle");
    expect(screen.queryByLabelText("Loading problem preview")).toBeNull();
  });
});
