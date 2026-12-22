// @vitest-environment jsdom
// The owner desk's Elo reset: one button that rebuilds every rating from the
// stored evidence, with a preview that writes nothing.

import React from 'react';
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("../utils/api.js", () => ({ default: api }));
vi.mock("../utils/AuthContext.jsx", () => ({
  useAuth: () => ({ user: { name: "Owner" }, logout: vi.fn() }),
}));

import OwnerDesk from "../v2/pages/OwnerDesk.jsx";

const RESULT = { problems: 200, people: 11, usersUpdated: 11, graded: 30, ungraded: 4 };

describe("owner desk Elo reset", () => {
  beforeEach(() => {
    api.get.mockImplementation((url) => {
      if (url === "/prose-owner/workspaces") {
        return Promise.resolve({
          data: [{ id: "w1", name: "Workspace", memberCount: 2, problemCount: 5, createdAt: "2026-01-01" }],
        });
      }
      if (url === "/prose-owner/maintenance") return Promise.resolve({ data: { active: false } });
      return Promise.resolve({ data: [] });
    });
    api.post.mockResolvedValue({ data: RESULT });
  });

  it("previews without writing, then resets every rating from the stored evidence", async () => {
    render(
      <MemoryRouter>
        <OwnerDesk />
      </MemoryRouter>,
    );

    const ratingsTab = await screen.findByRole("button", { name: /^ratings$/i });
    fireEvent.click(ratingsTab);

    expect(screen.getByText(/replayed in time order/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^preview$/i }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/prose-owner/ratings/reset", { dryRun: true }),
    );
    await waitFor(() => expect(screen.getByText(/Preview: 200 problems and 11 people/)).toBeTruthy());

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: /reset every elo/i }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/prose-owner/ratings/reset", {}),
    );
    await waitFor(() =>
      expect(screen.getByText(/Reset complete: 200 problems and 11 people, 30 graded reviews replayed/)).toBeTruthy(),
    );
    expect(confirm).toHaveBeenCalled();
    confirm.mockRestore();
  });
});
