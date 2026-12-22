// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../utils/api.js", () => ({ default: api }));
vi.mock("../utils/AuthContext.jsx", () => ({
  useAuth: () => ({ user: { id: "me", name: "Me", role: "ADMIN" }, applyUserPatch: vi.fn(), logout: vi.fn() }),
}));
vi.mock("../utils/DemoContext.jsx", () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock("../components/KatexRenderer.jsx", () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import Profile from "../v2/pages/Profile.jsx";

const TIKZ =
  "Find the area of the triangle.\\[2mm]\\begin{tikzpicture}\\draw (0,0)--(3,4);\\end{tikzpicture}";

const profile = {
  id: "u2",
  firstName: "Ben",
  lastName: "Okafor",
  initials: "BO",
  solverElo: 1588,
  authorElo: 918,
  createdAt: "2025-02-20T00:00:00Z",
  problems: [
    {
      id: "p1",
      displayId: "BO-0001",
      latex: TIKZ,
      stage: "Needs Review",
      eloRating: 1395,
      createdAt: "2026-01-02T00:00:00Z",
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url === "/user/u2") return Promise.resolve({ data: profile });
    if (url === "/stats/user/u2") {
      return Promise.resolve({
        data: { totalProblems: 1, reviewsGiven: 0, score: 0, rank: null, badges: {} },
      });
    }
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

describe("member profile rating display", () => {
  it("hides member profile Elo as a private internal number", async () => {
    render(
      <MemoryRouter initialEntries={["/users/u2"]}>
        <Routes>
          <Route path="/users/:id" element={<Profile />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "Ben Okafor" })).toBeTruthy();
    expect(document.querySelector(".v2-prof-meta .v2-prof-elo")).toBeNull();
    expect(screen.queryByText("Solver")).toBeNull();
    expect(screen.queryByText("Author")).toBeNull();
    expect(screen.queryByText("Combined")).toBeNull();
  });

  it("never renders a TikZ block in the problem list", async () => {
    render(
      <MemoryRouter initialEntries={["/users/u2"]}>
        <Routes>
          <Route path="/users/:id" element={<Profile />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("BO-0001")).toBeTruthy();
    expect(document.body.textContent).toContain("Find the area of the triangle.");
    expect(document.body.textContent).not.toContain("tikzpicture");
    expect(document.body.textContent).not.toContain("[2mm]");
  });
});
