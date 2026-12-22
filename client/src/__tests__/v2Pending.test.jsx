// @vitest-environment jsdom
//
// The pending screen is a real membership state: it must name the workspace
// from the signed-in user, not a hard-coded team.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const authState = vi.hoisted(() => ({
  user: {
    emailVerified: true,
    organization: { name: "LAMT" },
    membership: { status: "pending" },
  },
}));

vi.mock("../utils/AuthContext.jsx", () => ({
  useAuth: () => ({
    loading: false,
    user: authState.user,
    logout: vi.fn(),
  }),
}));

import Pending from "../v2/pages/Pending.jsx";

expect.extend(jestDomMatchers);
afterEach(cleanup);

describe("pending approval", () => {
  it("renders the real pending workspace and the approval copy", () => {
    render(
      <MemoryRouter>
        <Pending />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { name: "Waiting for approval" })).toBeInTheDocument();
    expect(screen.getByText("LAMT will let you in soon. We’ll email you.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("shows verify email and sign out for an approved but unverified member", () => {
    authState.user = {
      emailVerified: false,
      organization: { name: "LAMT" },
      membership: { status: "approved" },
    };
    render(
      <MemoryRouter>
        <Pending />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { name: "Verify your email" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open workspace" })).toBeNull();
  });

  it("shows the owner unlock message on a paused workspace", () => {
    authState.user = {
      emailVerified: true,
      organization: {
        name: "LAMT",
        access: { status: "paused", message: "Paused for a security review. Ask the owner for an unlock." },
      },
      membership: { status: "approved" },
    };
    render(
      <MemoryRouter>
        <Pending />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { name: "Workspace paused" })).toBeInTheDocument();
    expect(screen.getByText(/Ask the owner for an unlock/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request an unlock" })).toBeInTheDocument();
  });
});
