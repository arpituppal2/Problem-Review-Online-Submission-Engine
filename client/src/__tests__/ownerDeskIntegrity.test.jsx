// @vitest-environment jsdom
// The owner panel's integrity sweep: one button, four lists, and records that
// keep a label on every value so they can stack on a phone.

import React from 'react';
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));

vi.mock("../utils/api.js", () => ({ default: api }));
vi.mock("../utils/AuthContext.jsx", () => ({
  useAuth: () => ({ user: { name: "Owner" }, logout: vi.fn() }),
}));

import OwnerDesk from "../v2/pages/OwnerDesk.jsx";

const REPORT = {
  cached: false,
  generatedAt: "2026-11-26T10:00:00.000Z",
  totals: {
    problems: 2,
    organizations: 1,
    revisions: 3,
    duplicateKeyGroups: 1,
    keySwapRevisions: 1,
    emptiedSolutions: 1,
    problemsWithoutHistory: 1,
  },
  duplicateKeys: [
    {
      fingerprint: "abc123",
      problems: [
        { id: "p1", displayId: "MS-0015", organizationName: "LAMT", answer: "28" },
        { id: "p2", displayId: "MS-0019", organizationName: "LAMT", answer: "28" },
      ],
    },
  ],
  keySwaps: [
    {
      problemId: "p1",
      displayId: "MS-0015",
      organizationName: "LAMT",
      version: 4,
      userId: "6f1c2f0e-0b6a-4a4f-9d1a-4d0f2a1b7c33",
      at: "2026-11-20T09:15:00.000Z",
      solutionChanged: true,
      answerChanged: false,
    },
  ],
  emptiedSolutions: [
    {
      problemId: "p1",
      displayId: "MS-0015",
      organizationName: "LAMT",
      version: 5,
      userId: "6f1c2f0e-0b6a-4a4f-9d1a-4d0f2a1b7c33",
      at: "2026-11-21T08:00:00.000Z",
      lostLength: 311,
    },
  ],
  noHistory: [
    { id: "p3", displayId: "ZZ-0009", organizationName: "LAMT", createdAt: "2026-11-01T12:00:00.000Z" },
  ],
};

describe("owner panel integrity sweep", () => {
  beforeEach(() => {
    api.get.mockImplementation((url) => {
      if (url === "/prose-owner/workspaces") return Promise.resolve({ data: [] });
      if (url === "/prose-owner/maintenance") return Promise.resolve({ data: { active: false } });
      if (url === "/prose-owner/data-integrity") return Promise.resolve({ data: REPORT });
      return Promise.resolve({ data: [] });
    });
  });

  it("lists every signal, including problems with no history, and records keep their labels", async () => {
    render(
      <MemoryRouter>
        <OwnerDesk />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^integrity$/i }));
    fireEvent.click(screen.getByRole("button", { name: /run sweep/i }));

    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith("/prose-owner/data-integrity", { params: { refresh: 1 } }),
    );

    const noHistory = await screen.findByRole("table", { name: /problems with no history/i });
    expect(within(noHistory).getByRole("link", { name: "ZZ-0009" })).toBeTruthy();
    expect(noHistory.querySelector('td[data-label="Created"]')).toBeTruthy();

    const swaps = screen.getByRole("table", { name: /changed only the key/i });
    expect(swaps.querySelector('td[data-label="When"]').textContent).toMatch(/2026|Nov/);
    expect(swaps.querySelector(".v2-owner-id").textContent).toMatch(/^6f1c/);

    expect(screen.getByRole("table", { name: /sharing a key/i })).toBeTruthy();
    expect(screen.getByRole("table", { name: /emptied by an edit/i })).toBeTruthy();

    const totals = screen.getByLabelText("Integrity totals");
    expect(totals.textContent).toContain("Shared keys");
    expect(totals.textContent).toContain("No history");
  });
});
