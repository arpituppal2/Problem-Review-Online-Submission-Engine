// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../utils/api.js", () => ({ default: api }));
vi.mock("../components/KatexRenderer.jsx", () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import MyProblems from "../v2/pages/MyProblems.jsx";
import MyReviews from "../v2/pages/MyReviews.jsx";

afterEach(cleanup);

beforeEach(() => {
  api.get.mockReset();
});

const renderPage = (page) =>
  render(<MemoryRouter>{page}</MemoryRouter>);

describe("My Problems", () => {
  it("lists authored problems with their current stage", async () => {
    api.get.mockResolvedValue({
      data: [
        {
          id: "p1",
          displayId: "AL-0001",
          latex: "Find the least prime divisor of $2^{16}+1$.",
          stage: "Needs Review",
          _displayStatus: "Needs Review",
          eloRating: 1540,
          updatedAt: "2026-11-08T10:00:00Z",
        },
        {
          id: "p2",
          displayId: "GE-0004",
          latex: "Let $ABC$ be an acute triangle.",
          stage: "Endorsed",
          _displayStatus: "Endorsed",
          eloRating: 1710,
          updatedAt: "2026-11-07T10:00:00Z",
        },
      ],
    });

    renderPage(<MyProblems />);

    const needsFix = await screen.findByRole("link", { name: /AL-0001/ });
    expect(needsFix).toHaveAttribute("href", "/problem/AL-0001");
    expect(needsFix).toHaveTextContent("Needs a fix");
    expect(needsFix).toHaveTextContent("1,540");

    const ready = screen.getByRole("link", { name: /GE-0004/ });
    expect(ready).toHaveAttribute("href", "/problem/GE-0004");
    expect(ready).toHaveTextContent("Ready");
    expect(ready).toHaveTextContent("1,710");
  });

  it("says so when there are no problems yet", async () => {
    api.get.mockResolvedValue({ data: [] });
    renderPage(<MyProblems />);

    expect(await screen.findByText("No problems yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Write your first problem" })).toHaveAttribute(
      "href",
      "/write",
    );
  });
});

describe("My Reviews", () => {
  it("shows the reviewed problem's stage alongside the review state", async () => {
    api.get.mockResolvedValue({
      data: [
        {
          id: "f1",
          problemId: "p1",
          problem: {
            id: "p1",
            displayId: "AL-0001",
            latex: "Find the least prime divisor of $2^{16}+1$.",
            stage: "Needs Review",
            _displayStatus: "Needs Review",
          },
          comment: "Part (b) is ambiguous.",
          resolved: false,
          isEndorsement: false,
          createdAt: "2026-11-08T10:00:00Z",
        },
        {
          id: "f2",
          problemId: "p2",
          problem: {
            id: "p2",
            displayId: "GE-0004",
            latex: "Let $ABC$ be an acute triangle.",
            stage: "Endorsed",
            _displayStatus: "Endorsed",
          },
          comment: "Clean and publishable.",
          resolved: false,
          isEndorsement: true,
          createdAt: "2026-11-07T10:00:00Z",
        },
        {
          id: "f4",
          problemId: "I-0008",
          comment: "The prompt should say convex explicitly.",
          resolved: false,
          isEndorsement: false,
          createdAt: "2026-11-05T10:00:00Z",
        },
        {
          id: "f3",
          problemId: "p3",
          problem: {
            id: "p3",
            displayId: "CO-0009",
            latex: "Count the lattice paths.",
            stage: "Resolved",
            _displayStatus: "Resolved",
          },
          comment: "The edge case is fixed.",
          resolved: true,
          isEndorsement: false,
          createdAt: "2026-11-06T10:00:00Z",
        },
      ],
    });

    renderPage(<MyReviews />);

    const open = await screen.findByRole("link", { name: /AL-0001/ });
    expect(open).toHaveAttribute("href", "/problem/AL-0001");
    expect(open).toHaveTextContent("Needs a fix");
    expect(open).toHaveTextContent("Open");
    expect(open).toHaveTextContent("Part (b) is ambiguous.");

    const endorsed = screen.getByRole("link", { name: /GE-0004/ });
    expect(endorsed).toHaveTextContent("Ready");
    expect(endorsed).toHaveTextContent("Endorsed");

    const resolved = screen.getByRole("link", { name: /CO-0009/ });
    expect(resolved).toHaveTextContent("Resolved");
    expect(resolved).toHaveTextContent("The edge case is fixed.");

    // A review whose payload omits its problem still gets the stage the review
    // itself implies, never a dash in the Stage column.
    const missingProblem = screen.getByRole("link", { name: /I-0008/ });
    expect(missingProblem).toHaveTextContent("Needs a fix");
    expect(missingProblem).not.toHaveTextContent("—");
    expect(screen.queryByText(/Reviews you have given/)).toBeNull();
  });

  it("says so when you have not reviewed anything yet", async () => {
    api.get.mockResolvedValue({ data: [] });
    renderPage(<MyReviews />);

    expect(await screen.findByText("No reviews yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Review a problem" })).toHaveAttribute(
      "href",
      "/review",
    );
  });
});
