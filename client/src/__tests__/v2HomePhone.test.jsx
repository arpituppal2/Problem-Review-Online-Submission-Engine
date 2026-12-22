// @vitest-environment jsdom
//
// A phone home shows one queue at a time behind a tab row. The desktop desk
// stacks every section; on a narrow screen that stack buried the work waiting
// on the member under several other sections.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

expect.extend(jestDomMatchers);

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../utils/api.js", () => ({ default: { get } }));

import Home from "../v2/pages/Home.jsx";

const originalMatchMedia = window.matchMedia;

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
}

const COCKPIT = {
  attention: {
    assembling: [{ id: "exam-1", name: "Spring Open 2026", filled: 6, total: 10 }],
  },
  needsReview: [],
  reviewQueue: [
    {
      id: "p2",
      displayId: "P-231",
      latex: "In $\\triangle ABC$, $AB = 13$ and $AC = 14$.",
      authorName: "Sam",
      authorId: "u-sam",
      eloRating: 1685,
      createdAt: new Date().toISOString(),
    },
  ],
  recentActivity: [
    {
      id: "act-1",
      type: "submission",
      problemId: "a1",
      displayId: "A-1",
      description: "Activity item one",
      createdAt: new Date().toISOString(),
    },
  ],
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

beforeEach(() => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
  window.matchMedia = vi.fn(() => ({
    matches: true,
    media: "(max-width: 600px)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  get.mockReset();
  get.mockImplementation((url) => {
    if (url === "/stats/cockpit") return Promise.resolve({ data: COCKPIT });
    if (url === "/user/scratchpad") return Promise.resolve({ data: SCRATCHPAD });
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });
});

afterEach(() => {
  cleanup();
  if (originalMatchMedia) window.matchMedia = originalMatchMedia;
  else delete window.matchMedia;
});

describe("Home on a phone", () => {
  it("opens on one queue and switches the list from the tab row", async () => {
    render(
      <MemoryRouter>
        <Home firstName="Ada" user={{ id: "u1", name: "Ada One" }} />
      </MemoryRouter>,
    );

    const tabs = await screen.findByRole("tablist", { name: "Work queues" });
    const review = screen.getByRole("tab", { name: /^Review/ });
    expect(review).toHaveAttribute("aria-selected", "true");
    expect(tabs).toContainElement(review);
    expect(screen.getByRole("tab", { name: /^History/ })).toBeInTheDocument();

    expect(await screen.findByRole("link", { name: /P-231/ })).toBeInTheDocument();
    expect(screen.queryByText("Activity item one")).toBeNull();
    expect(screen.queryByText("Problem ideas")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /^Drafts/ }));
    expect(screen.getByRole("link", { name: /Problem ideas/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /P-231/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /^Drafts/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});