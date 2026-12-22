// @vitest-environment jsdom
//
// A portal menu opened from the hover-peek sidebar sits outside the rail's
// DOM box. The pointer must count as inside while it works in that menu, or
// the sidebar retracts behind the menu.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const { get } = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: [] })),
}));

vi.mock("../utils/api.js", () => ({ default: { get, put: vi.fn(), post: vi.fn() } }));
vi.mock("../utils/AuthContext.jsx", () => ({
  useAuth: () => ({ user: { id: "u1", name: "Ada" }, logout: vi.fn() }),
}));
vi.mock("../components/GlobalChatDrawer.jsx", () => ({ default: () => null }));

import Shell from "../v2/shell/Shell.jsx";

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

function renderShell() {
  return render(
    <MemoryRouter initialEntries={["/home"]}>
      <Routes>
        <Route element={<Shell user={{ name: "Ada" }} ratingLabel="1200" />}>
          <Route path="*" element={<div>page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("collapsed sidebar peek with the account menu", () => {
  it("stays open while the pointer uses the account menu and closes after leaving", async () => {
    const { container } = renderShell();
    const app = container.querySelector(".v2-app");

    fireEvent.keyDown(window, { key: "[" });
    await waitFor(() => expect(app).toHaveAttribute("data-collapsed", "1"));

    fireEvent.pointerOver(container.querySelector(".v2-side-peek-zone"));
    await waitFor(() => expect(app).toHaveAttribute("data-peek", "1"));

    fireEvent.click(screen.getByRole("button", { name: /Ada/ }));
    const menu = await screen.findByRole("menu", { name: "Account" });
    expect(menu.closest(".v2-side")).toBeNull();

    const dark = within(menu).getByRole("button", { name: "Dark" });
    fireEvent.pointerMove(dark, { clientX: 120, clientY: 420, pointerType: "mouse" });
    fireEvent.click(dark);
    await new Promise((resolve) => setTimeout(resolve, 550));

    expect(app).toHaveAttribute("data-peek", "1");
    expect(app).toHaveAttribute("data-peek-leaving", "0");
    expect(screen.getByRole("menu", { name: "Account" })).toBeInTheDocument();

    fireEvent.pointerMove(container.querySelector("main.v2-panel"), {
      clientX: 500,
      clientY: 300,
      pointerType: "mouse",
    });
    await waitFor(() => expect(app).toHaveAttribute("data-peek-leaving", "1"), {
      timeout: 800,
    });
  });
});
