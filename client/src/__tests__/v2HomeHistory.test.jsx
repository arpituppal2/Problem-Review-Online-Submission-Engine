// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../utils/api.js", () => ({ default: { get } }));

import Home from "../v2/pages/Home.jsx";

expect.extend(jestDomMatchers);
afterEach(cleanup);

const now = Date.now();
const COCKPIT = {
  attention: { assembling: [] },
  needsReview: [],
  reviewQueue: [
    {
      id: "p2",
      displayId: "P-231",
      latex: "In triangle ABC, AB = 13.",
      authorName: "Sam",
      eloRating: 1685,
      createdAt: new Date(now - 120000).toISOString(),
    },
  ],
  myProblems: [],
  recentActivity: [
    {
      id: "act-1",
      type: "submission",
      description: "Someone else wrote P-999",
      createdAt: new Date(now - 60000).toISOString(),
    },
  ],
  history: [
    {
      id: "you-1",
      type: "feedback",
      problemId: "p2",
      displayId: "P-231",
      description: "You reviewed P-231",
      createdAt: new Date(now - 45 * 60 * 1000).toISOString(),
    },
    {
      id: "you-2",
      type: "testsolve",
      examId: "exam-1",
      description: "You testsolved “Spring Open 2026”",
      createdAt: new Date(now - 3 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: "you-3",
      type: "revision",
      problemId: "p2",
      displayId: "P-231",
      description: "You edited P-231 45 days ago",
      createdAt: new Date(now - 45 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ],
};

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
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
  get.mockReset();
  get.mockImplementation((url) => {
    if (url === "/stats/cockpit") return Promise.resolve({ data: COCKPIT });
    if (url === "/user/scratchpad") return Promise.resolve({ data: { files: [] } });
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });
});

const renderHome = (entry = "/home") =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Home firstName="Ada" user={{ id: "u1", name: "Ada One" }} />
    </MemoryRouter>,
  );

describe("dashboard history section", () => {
  it("adds History to the desk and keeps only the last thirty days", async () => {
    const { container } = renderHome();
    await screen.findByRole("link", { name: "Needs your review, 1" });

    const section = container.querySelector(
      '.v2-hub-group[data-section-id="history"]',
    );
    expect(section).not.toBeNull();
    expect(within(section).getByText("History")).toBeInTheDocument();
    expect(section.querySelector(".v2-hub-group__count").textContent).toBe("2");
    expect(section.querySelector(".v2-hub-group__link").tagName).toBe("SPAN");
    expect(section.textContent).toContain("You reviewed P-231");
    expect(section.textContent).toContain("You testsolved “Spring Open 2026”");
    expect(section.textContent).not.toContain("You edited P-231 45 days ago");
    expect(
      [...section.querySelectorAll(".v2-hub-row__hit")].map((link) =>
        link.getAttribute("href"),
      ),
    ).toEqual(["/problem/p2", "/exams/exam-1"]);

    const groups = container.querySelectorAll(".v2-hub-group");
    expect(groups[groups.length - 1].getAttribute("data-section-id")).toBe(
      "history",
    );
    expect(screen.queryByRole("tablist", { name: "Dashboard view" })).toBeNull();
    expect(container.querySelector(".v2-hub-tabs")).toBeNull();
  });

  it("ignores the retired history view parameter", async () => {
    const { container } = renderHome("/home?view=history");
    await screen.findByRole("link", { name: "Needs your review, 1" });

    expect(container.querySelector(".v2-hub-history")).toBeNull();
    expect(
      container.querySelector('.v2-hub-group[data-section-id="history"]'),
    ).not.toBeNull();
    expect(screen.queryByText("Your desk")).toBeNull();
  });
});
