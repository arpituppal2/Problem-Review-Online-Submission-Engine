// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const get = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({
  user: null,
  applyUserPatch: vi.fn(),
  logout: vi.fn(),
}));

vi.mock("../utils/api.js", () => ({ default: { get, patch, post } }));
vi.mock("../utils/AuthContext.jsx", () => ({ useAuth: () => auth }));
vi.mock("../utils/DemoContext.jsx", () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock("../v2/shell/Header.jsx", () => ({ default: () => <div /> }));

import Settings from "../v2/pages/Settings.jsx";

expect.extend(jestDomMatchers);

function organization(overrides = {}) {
  return {
    id: "org-1",
    name: "LAMT",
    topics: ["Algebra"],
    problemIdPolicy: "initials_sequence",
    problemIdPrefix: "AU",
    minimumAcceptedProblems: 0,
    settings: {},
    ...overrides,
  };
}

function open(section) {
  return render(
    <MemoryRouter initialEntries={[`/settings?section=${section}`]}>
      <Settings />
    </MemoryRouter>,
  );
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  auth.user = {
    id: "u1",
    firstName: "Ada",
    lastName: "Lovelace",
    email: "ada@example.com",
    organization: organization(),
  };
  get.mockResolvedValue({ data: { tournamentCode: "JOIN-2026" } });
  patch.mockResolvedValue({ data: organization() });
  post.mockResolvedValue({ data: { success: true } });
});

describe("Workspace setup", () => {
  it("keeps the join-code row compact without helper copy", () => {
    open("Workspace");

    expect(screen.queryByText(/Share this code with team members/i)).toBeNull();
    expect(screen.queryByLabelText("Topics")).toBeNull();
    expect(screen.getByRole("button", { name: /Copy code/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Reveal/i })).toBeInTheDocument();
    expect(screen.queryByText("RMT26")).toBeNull();
  });

  it("reveals the real team code from the workspace code endpoint", async () => {
    open("Workspace");

    fireEvent.click(screen.getByRole("button", { name: /Reveal/i }));

    await waitFor(() => expect(get).toHaveBeenCalledWith("/workspace/code"));
    expect(await screen.findByText("JOIN-2026")).toBeInTheDocument();
  });

  it("saves problem codes and review rules from the Home setup links", async () => {
    patch.mockResolvedValueOnce({
      data: organization({
        problemIdPolicy: "global_number",
        problemIdPrefix: "LAMT",
        minimumAcceptedProblems: 2,
      }),
    });
    open("Workspace");

    fireEvent.change(screen.getByLabelText("Problem code policy"), {
      target: { value: "global_number" },
    });
    fireEvent.change(screen.getByLabelText("Problem code prefix"), {
      target: { value: "lamt" },
    });
    fireEvent.change(screen.getByLabelText("Minimum accepted reviews"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Require endorsements for Ready stage" }));
    fireEvent.click(screen.getByRole("button", { name: "Unresolved feedback blocks Ready stage" }));
    fireEvent.click(screen.getByRole("button", { name: "Save workspace setup" }));

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/organizations/org-1/settings", {
        problemIdPolicy: "global_number",
        problemIdPrefix: "LAMT",
        minimumAcceptedProblems: 2,
        requireEndorsements: false,
        unresolvedBlocksReady: false,
      }),
    );
    expect(await screen.findByText(/workspace setup saved/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Topics")).toBeNull();
  });

  it("keeps every entered setup value when the save fails", async () => {
    patch.mockRejectedValueOnce(new Error("offline"));
    open("Workspace");

    fireEvent.change(screen.getByLabelText("Problem code prefix"), {
      target: { value: "GEO" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save workspace setup" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn.t save/i);
    expect(screen.getByLabelText("Problem code prefix")).toHaveValue("GEO");
  });
});

describe("Discord setup", () => {
  it("saves the Discussions auto-archive window", async () => {
    patch.mockResolvedValueOnce({
      data: organization({ settings: { discussions: { archiveAfterDays: 14 } } }),
    });
    open("Integrations");

    fireEvent.change(screen.getByLabelText("Auto-archive inactive threads after"), {
      target: { value: "14" },
    });

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/organizations/org-1/settings", {
        settings: { discussions: { archiveAfterDays: 14 } },
      }),
    );
    expect(
      await screen.findByText(/auto-archive after 14 days of inactivity/i),
    ).toBeInTheDocument();
  });

  it("saves the webhook so the setup checklist can mark Discord connected", async () => {
    const webhookUrl = "https://discord.com/api/webhooks/123/abc";
    patch.mockResolvedValueOnce({
      data: organization({ settings: { discord: { webhookUrl, enabled: true } } }),
    });
    open("Integrations");

    fireEvent.change(screen.getByLabelText("Discord webhook URL"), {
      target: { value: webhookUrl },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Discord webhook" }));

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/organizations/org-1/settings", {
        settings: { discord: { webhookUrl, enabled: true } },
      }),
    );
    expect(await screen.findByText(/discord webhook saved/i)).toBeInTheDocument();
  });

  it("keeps the webhook URL when saving fails", async () => {
    const webhookUrl = "https://discord.com/api/webhooks/123/abc";
    patch.mockRejectedValueOnce(new Error("offline"));
    open("Integrations");

    fireEvent.change(screen.getByLabelText("Discord webhook URL"), {
      target: { value: webhookUrl },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Discord webhook" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn.t save/i);
    expect(screen.getByLabelText("Discord webhook URL")).toHaveValue(webhookUrl);
  });

  it("displays setup instructions, security guarantee, and per-event toggles", async () => {
    open("Integrations");

    expect(screen.getByText(/How to connect Discord in 3 steps/i)).toBeInTheDocument();
    expect(screen.getByText(/Zero Problem Leakage Guarantee/i)).toBeInTheDocument();
    expect(screen.getByText(/New problem submitted/i)).toBeInTheDocument();
    expect(screen.getByText(/Review submitted/i)).toBeInTheDocument();
    expect(screen.getByText(/Test-solve completed/i)).toBeInTheDocument();
    expect(screen.getByText(/Stale review alerts/i)).toBeInTheDocument();
    expect(screen.queryByText(/Problem ready/i)).toBeNull();
    expect(screen.queryByText(/Exam published/i)).toBeNull();
    expect(screen.queryByText(/Contest site/i)).toBeNull();
    expect(screen.queryByText(/^Webhooks$/)).toBeNull();
  });

  it("persists canonical event preferences and migrates the legacy test-solve key", async () => {
    const webhookUrl = "https://discord.com/api/webhooks/123/abc";
    const savedOrg = organization({
      settings: {
        discord: {
          webhookUrl,
          enabled: true,
          events: {
            newProblems: true,
            newReviews: false,
            problemReady: true,
            examPublished: true,
            testsolveCompleted: true,
          },
        },
      },
    });
    auth.user.organization = savedOrg;
    patch.mockResolvedValue({ data: savedOrg });
    open("Integrations");

    // Toggle 'Review submitted'
    const reviewTog = screen.getByRole("button", { name: "Review submitted" });
    fireEvent.click(reviewTog);

    fireEvent.change(screen.getByLabelText("Discord webhook URL"), {
      target: { value: webhookUrl },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Discord webhook" }));

    await waitFor(() => {
      const calls = patch.mock.calls.filter(([url]) => url === "/organizations/org-1/settings");
      expect(calls.length).toBeGreaterThan(0);
      const discord = calls[calls.length - 1][1].settings.discord;
      expect(discord.webhookUrl).toBe(webhookUrl);
      expect(discord.enabled).toBe(true);
      expect(discord.events.newReviews).toBe(true);
      expect(discord.events.testsolves).toBe(true);
      expect(discord.events).not.toHaveProperty("problemReady");
      expect(discord.events).not.toHaveProperty("examPublished");
      expect(discord.events).not.toHaveProperty("testsolveCompleted");
    });
  });
});
