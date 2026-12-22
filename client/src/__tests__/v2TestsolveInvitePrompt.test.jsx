// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { fireEvent } from "@testing-library/dom";
import { MemoryRouter } from "react-router-dom";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../utils/api.js", () => ({ default: { get } }));

import TestsolveInvitePrompt from "../v2/shell/TestsolveInvitePrompt.jsx";

const INVITE = {
  id: "invite-1",
  examId: "exam-2",
  examName: "Demo 2026 — Review Run",
  timeLimit: 60,
  password: "demo",
};

const renderPrompt = () =>
  render(
    <MemoryRouter initialEntries={["/home"]}>
      <TestsolveInvitePrompt />
    </MemoryRouter>,
  );

afterEach(cleanup);

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: [INVITE] });
  window.localStorage.clear();
});

describe("test-solve invitation prompt", () => {
  it("shows the exam, password and one start action", async () => {
    renderPrompt();
    const prompt = await screen.findByRole("status", { name: "Test-solve invitation" });
    expect(prompt.textContent).toContain("60 min · Password demo");
    expect(screen.getByRole("button", { name: "Start test-solve" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Don't show again" })).toBeTruthy();
  });

  it("closes with the X for this session", async () => {
    renderPrompt();
    await screen.findByRole("status", { name: "Test-solve invitation" });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss test-solve invitation" }));
    expect(screen.queryByRole("status", { name: "Test-solve invitation" })).toBeNull();
    expect(window.localStorage.getItem("prose.testsolve-invite-dismissed")).toBeNull();
  });

  it("refreshes on a five-minute beat and never while hidden", async () => {
    const originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    vi.useFakeTimers();
    try {
      renderPrompt();
      await act(async () => { await Promise.resolve(); });
      expect(get).toHaveBeenCalledTimes(1);

      await act(async () => {
        vi.advanceTimersByTime(60_000);
        await Promise.resolve();
      });
      expect(get).toHaveBeenCalledTimes(1);

      await act(async () => {
        vi.advanceTimersByTime(4 * 60_000);
        await Promise.resolve();
      });
      expect(get).toHaveBeenCalledTimes(2);

      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      await act(async () => {
        vi.advanceTimersByTime(5 * 60_000);
        await Promise.resolve();
      });
      expect(get).toHaveBeenCalledTimes(2);
    } finally {
      if (originalHidden) Object.defineProperty(document, "hidden", originalHidden);
      else delete document.hidden;
      vi.useRealTimers();
    }
  });

  it("remembers Don’t show again across mounts", async () => {
    const first = renderPrompt();
    await screen.findByRole("status", { name: "Test-solve invitation" });
    fireEvent.click(screen.getByRole("button", { name: "Don't show again" }));
    expect(window.localStorage.getItem("prose.testsolve-invite-dismissed")).toContain("invite-1");
    first.unmount();

    renderPrompt();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("status", { name: "Test-solve invitation" })).toBeNull();
  });
});
