// @vitest-environment jsdom
//
// Public/auth wave guards: every marketing/auth URL must render its own V2
// surface, the pricing toggle must be live, and the contact control must call
// the support endpoint rather than looking decorative.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const { post } = vi.hoisted(() => ({
  post: vi.fn(() => Promise.resolve({ data: { ok: true } })),
}));
vi.mock("../utils/api.js", () => ({
  default: { post, get: vi.fn(() => Promise.resolve({ data: [] })) },
}));
vi.mock("../utils/AuthContext.jsx", () => ({
  useAuth: () => ({ login: vi.fn(), consumePasskeySession: vi.fn() }),
}));

import PublicPricing from "../v2/public/PublicPricing.jsx";
import PublicDocs from "../v2/public/PublicDocs.jsx";
import PublicHeader from "../v2/public/PublicChrome.jsx";
import Login from "../v2/pages/Login.jsx";
import Forgot from "../v2/pages/Forgot.jsx";

expect.extend(jestDomMatchers);
afterEach(cleanup);
beforeEach(() => {
  post.mockClear();
  window.localStorage?.clear();
});

const cwd = globalThis.process?.cwd?.() || "";
const appPath = [
  resolve(cwd, "src/v2/App.jsx"),
  resolve(cwd, "client/src/v2/App.jsx"),
].find((path) => existsSync(path));
const appSource = readFileSync(appPath, "utf8");

describe("V2 public/auth route manifest", () => {
  it.each([
    ["/", 'MarketingLanding variant="landing"'],
    // /demo is an action route now: it starts a session and lands in the desk.
    ["/demo", "<DemoEntry"],
    ["/pricing", "PublicPricing"],
    ["/about", 'PublicDocs type="about"'],
    ["/security", 'PublicDocs type="security"'],
    ["/help", 'PublicDocs type="help"'],
    ["/changelog", 'PublicDocs type="changelog"'],
    ["/privacy", 'PublicDocs type="privacy"'],
    ["/terms", 'PublicDocs type="terms"'],
    ["/contact", 'PublicDocs type="contact"'],
    ["/create-organization", "<Signup"],
    ["/signup", "<Signup"],
    ["/register", "<Signup"],
    ["/create-team", "<Signup"],
    ["/onboarding/create", 'Signup variant="onboarding"'],
    ["/reset", "<Reset"],
    ["/docs", 'PublicDocs type="help"'],
    ["/forgot-password", "<Forgot"],
    ["/reset-password", "<Reset"],
    ["/join", "<Join"],
    ["/pending", "<Pending"],
    ["/owner", "<OwnerDesk"],
  ])("maps %s to its V2 surface", (_path, marker) => {
    expect(appSource).toContain(marker);
  });

  it("never falls back to the legacy wide-card public pages", () => {
    expect(appSource).not.toContain("../pages/LandingPage.jsx");
    expect(appSource).not.toContain("../pages/CreateOrganization.jsx");
    expect(appSource).not.toContain("../pages/ForgotPassword.jsx");
    expect(appSource).not.toContain("../pages/ResetPassword.jsx");
    expect(appSource).not.toContain("../pages/OwnerPanel.jsx");
  });
});

describe("public controls", () => {
  it("switches the pricing cycle and start-trial destinations", () => {
    render(
      <MemoryRouter>
        <PublicPricing />
      </MemoryRouter>
    );
    expect(document.querySelector(".v2-public")).toHaveAttribute("data-theme", "light");
    const monthly = screen.getByRole("button", { name: "Monthly" });
    fireEvent.click(monthly);
    expect(monthly).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Annual/ })).toHaveAttribute("aria-pressed", "false");
    const regional = screen
      .getAllByRole("link", { name: /Choose Plan/ })
      .find((link) => link.getAttribute("href") === "/create-organization?plan=hobbyist");
    expect(regional).toBeTruthy();
  });

  it("validates the contact form inline and posts a valid inquiry", async () => {
    render(
      <MemoryRouter>
        <PublicDocs type="contact" />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Enter your full name.")).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada One" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.org" } });
    fireEvent.change(screen.getByLabelText("Details"), { target: { value: "Need a grant." } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][0]).toBe("/public/support/tickets");
    expect(post.mock.calls[0][1].question).toContain("Need a grant.");
  });

  it("renders comprehensive help documentation and shortcuts", () => {
    render(
      <MemoryRouter>
        <PublicDocs type="help" />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { name: "Help & Documentation" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /copy page/i })).not.toBeInTheDocument();
    expect(screen.getAllByText(/1\. Overview & Velocity HUD/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/2\. Problem Authoring, LaTeX Macros/i)).toBeInTheDocument();
    expect(screen.getByText(/3\. Blind Peer Review & the 3-Axis Rubric/i)).toBeInTheDocument();
    expect(screen.getByText(/4\. Problem Inventory, Semantic Search/i)).toBeInTheDocument();
    expect(screen.getAllByText(/6\. Exam Assembly & Packet Compilation/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/11\. Workspace Administration, RBAC/i)).toBeInTheDocument();
    expect(document.querySelector(".v2-public")).toHaveAttribute("data-theme", "light");
    expect(screen.getByText("Keyboard reference")).toBeInTheDocument();
    expect(screen.getAllByText(/Open Omni-Search/i).length).toBeGreaterThanOrEqual(1);
  });

  it("renders historical multi-week changelog with category filters", () => {
    render(
      <MemoryRouter>
        <PublicDocs type="changelog" />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { name: "Changelog" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All Updates" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Features" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Security" })).toBeInTheDocument();

    // Filter to Security updates
    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(screen.getByRole("button", { name: "Security" })).toHaveClass("is-active");
    expect(screen.getAllByText(/Security/i).length).toBeGreaterThan(0);
  });

  it("renders security architecture and zero-leakage guarantees", () => {
    render(
      <MemoryRouter>
        <PublicDocs type="security" />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { name: "Security" })).toBeInTheDocument();
    expect(screen.getByText(/Multi-Tenant PostgreSQL RLS/i)).toBeInTheDocument();
    expect(screen.getByText(/AES-256-GCM Field Encryption & Blind Serializers/i)).toBeInTheDocument();
    expect(screen.getByText(/Blind Review Network Isolation/i)).toBeInTheDocument();
  });
});

describe("public wave repairs", () => {
  it("keeps the public navigation to Pricing and About", () => {
    render(
      <MemoryRouter>
        <PublicHeader />
      </MemoryRouter>
    );
    expect(screen.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute("href", "/about");
    expect(screen.queryByRole("link", { name: "Documentation" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Security" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Advisory" })).toBeNull();
  });

  it.each(["about", "security", "help", "privacy", "terms"])(
    "gives %s the full content width with no table-of-contents rail",
    (type) => {
      const { container } = render(
        <MemoryRouter>
          <PublicDocs type={type} />
        </MemoryRouter>
      );
      expect(container.querySelector(".v2-docs-toc-rail")).toBeNull();
      expect(container.querySelector(".v2-docs-toc")).toBeNull();
      expect(screen.queryByText("On this page")).toBeNull();
      expect(container.querySelector(".v2-docs-main")).toBeTruthy();
    }
  );

  it("scrolls the requested section into view when the hash is present", async () => {
    const original = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      render(
        <MemoryRouter initialEntries={["/help#assembly"]}>
          <PublicDocs type="help" />
        </MemoryRouter>
      );
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
      expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById("assembly"));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("lets the browser surface the app's inline login error instead of blocking submit", async () => {
    const { container } = render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );
    expect(container.querySelector("form")).toHaveAttribute("novalidate");
    fireEvent.change(screen.getByLabelText("Team code"), { target: { value: "ABC123" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/valid email address/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps the back-to-homepage control at the top of the sign-in page", () => {
    const { container } = render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );
    const back = container.querySelector(".v2-auth-back");
    expect(back).toHaveAttribute("href", "/");
    expect(back).toHaveTextContent("Back to homepage");
  });

  it("uses the P.R.O.S.E. wordmark on the recovery card", () => {
    render(
      <MemoryRouter>
        <Forgot />
      </MemoryRouter>
    );
    expect(screen.getByText("P.R.O.S.E.")).toHaveClass("v2-auth-wordmark");
  });
});
