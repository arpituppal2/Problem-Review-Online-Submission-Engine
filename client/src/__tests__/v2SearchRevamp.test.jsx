// @vitest-environment jsdom
// Vitest compiles this test with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

const apiMock = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("../utils/api.js", () => ({ default: apiMock }));
vi.mock("../utils/scout.js", () => ({ useScoutEnabled: () => true }));

import SearchDialog from "../v2/shell/SearchDialog.jsx";

const SEARCH_RESULTS = {
  problems: [
    {
      id: "p1",
      displayId: "ALG-1",
      snippet: "Find the area of a triangle with side lengths 3, 4, and 5.",
      topics: ["Geometry"],
      stage: "Needs Review",
      difficulty: 6,
      author: "Maya Lin",
    },
    {
      id: "p2",
      displayId: "NT-2",
      snippet: "Prove an inequality about triangular numbers.",
      topics: ["Number Theory"],
      stage: "Endorsed",
      difficulty: 4,
      author: "Chloe Park",
    },
  ],
  exams: [],
  people: [],
  topics: [],
};

const MEMBERS = [
  {
    userId: "u1",
    role: "admin",
    user: { id: "u1", firstName: "Maya", lastName: "Lin", initials: "ML" },
  },
  { userId: "u2", name: "Chloe Park", initials: "CP", role: "writer" },
];

/* jsdom in this runner has no Storage; give the dialog a fresh map. */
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
  apiMock.get.mockReset();
  apiMock.get.mockImplementation((url) => {
    if (url === "/workspace/roster") return Promise.resolve({ data: MEMBERS });
    if (url === "/search") return Promise.resolve({ data: SEARCH_RESULTS });
    return Promise.resolve({ data: [] });
  });
});

afterEach(() => {
  cleanup();
});

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

function renderSearch(path = "/") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <SearchDialog open onClose={vi.fn()} />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("global search revamp", () => {
  it("keeps the filters in the dialog header, above the list", async () => {
    renderSearch();

    expect(
      await screen.findByRole("button", { name: /From: Anyone/i }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /In: Everywhere/i }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Status: Any status/i }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Filter by topic")).toBeTruthy();

    const filters = document.querySelector(".v2-search__filters");
    expect(filters?.previousElementSibling?.className).toContain(
      "v2-search__bar",
    );
    expect(screen.getByRole("group", { name: "Filters" })).toBeTruthy();

    // No query yet: history is the body, and no separate filter menu exists.
    expect(screen.getByText("History")).toBeTruthy();
    expect(screen.getByText("Recent searches will appear here.")).toBeTruthy();
    expect(document.querySelector(".v2-search__menu")).toBeNull();
  });

  it("browses a member's problems straight from the header filter", async () => {
    renderSearch();

    fireEvent.click(
      await screen.findByRole("button", { name: /From: Anyone/i }),
    );
    const fromList = await screen.findByRole("listbox", { name: "From" });
    fireEvent.click(within(fromList).getByRole("option", { name: /Maya Lin/i }));

    // No typing: the filter alone asks the server for that member's work.
    expect(await screen.findByText("ALG-1")).toBeTruthy();
    expect(screen.queryByText("NT-2")).toBeNull();
    expect(apiMock.get).toHaveBeenCalledWith("/search", {
      params: { q: "Maya Lin" },
    });
    expect(screen.getByRole("button", { name: /From: Maya Lin/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
    expect(apiMock.get).toHaveBeenCalledWith("/workspace/roster");
    expect(apiMock.get).not.toHaveBeenCalledWith("/users");
    expect(apiMock.get).not.toHaveBeenCalledWith("/workspace/members");
  });

  it("searches only the conversations returned for the signed-in member", async () => {
    apiMock.get.mockImplementation((url) => {
      if (url === "/workspace/roster") return Promise.resolve({ data: MEMBERS });
      if (url === "/search")
        return Promise.resolve({
          data: {
            ...SEARCH_RESULTS,
            conversations: [
              {
                id: "pc-1",
                title: "Design edits",
                isGroup: true,
                members: ["Maya Lin", "Chloe Park"],
                memberCount: 3,
              },
            ],
          },
        });
      return Promise.resolve({ data: [] });
    });
    renderSearch();

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "Design" },
    });

    expect(await screen.findByText("Design edits")).toBeTruthy();
    const group = screen.getByRole("button", { name: /^Conversations/i });
    expect(group.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByText("Design edits"));
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe("/discussions/dm/pc-1"),
    );
  });

  it("collapses and reopens a result group from its header", async () => {
    renderSearch();

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "triangle" },
    });
    expect(await screen.findByText("ALG-1")).toBeTruthy();

    const header = screen.getByRole("button", { name: /^Problems/i });
    expect(header.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("ALG-1")).toBeNull();

    fireEvent.click(header);
    expect(await screen.findByText("ALG-1")).toBeTruthy();
  });

  it("narrows a typed query by author and clears it again", async () => {
    renderSearch();

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "triangle" },
    });
    expect(await screen.findByText("ALG-1")).toBeTruthy();
    expect(screen.getByText("NT-2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /From: Anyone/i }));
    const fromList = await screen.findByRole("listbox", { name: "From" });
    fireEvent.click(within(fromList).getByRole("option", { name: /Maya Lin/i }));

    expect(await screen.findByText("ALG-1")).toBeTruthy();
    expect(screen.queryByText("NT-2")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(await screen.findByText("NT-2")).toBeTruthy();
  });

  it("puts matches from the current archive page first without duplicating them", async () => {
    apiMock.get.mockImplementation((url) => {
      if (url === "/workspace/roster") return Promise.resolve({ data: MEMBERS });
      if (url === "/search")
        return Promise.resolve({
          data: {
            problems: [
              {
                id: "archived-1",
                displayId: "AR-11",
                snippet: "An archived triangle problem.",
                stage: "Archived",
                topics: ["Geometry"],
              },
              {
                id: "active-1",
                displayId: "AL-12",
                snippet: "An active triangle problem.",
                stage: "Needs Review",
                topics: ["Geometry"],
              },
            ],
            exams: [],
            people: [],
            topics: [],
          },
        });
      return Promise.resolve({ data: [] });
    });
    renderSearch("/archive?tab=archived");

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "triangle" },
    });

    expect(await screen.findByText("AR-11")).toBeTruthy();
    expect(screen.getAllByText("AR-11")).toHaveLength(1);
    const groups = [...document.querySelectorAll(".v2-search__gt-label")].map(
      (node) => node.textContent,
    );
    expect(groups[0]).toContain("Problems");
    expect(groups).not.toContain("On this page");

    const rows = [...document.querySelectorAll(".v2-search__row")];
    const archivedRow = rows.find((row) => row.textContent.includes("AR-11"));
    const activeRow = rows.find((row) => row.textContent.includes("AL-12"));
    expect(archivedRow).toBeTruthy();
    expect(activeRow).toBeTruthy();
    expect(rows.indexOf(archivedRow)).toBeLessThan(rows.indexOf(activeRow));
    expect(within(archivedRow).getByText("This page")).toBeTruthy();
    expect(within(activeRow).queryByText("This page")).toBeNull();
  });

  it("shows matching results without a footer count", async () => {
    renderSearch();

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "triangle" },
    });

    expect(await screen.findByText("ALG-1")).toBeTruthy();
    expect(document.querySelector(".v2-search__foot")).toBeNull();
    expect(screen.queryByText("2 results")).toBeNull();
  });

  it("records a search when a result is opened", async () => {
    renderSearch();

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "triangle" },
    });
    fireEvent.click(await screen.findByText("ALG-1"));

    await waitFor(() => {
      const history = JSON.parse(
        window.localStorage.getItem("prose:search_history") || "[]",
      );
      expect(history[0]).toMatchObject({
        q: "triangle",
        filters: { from: "all", area: "all", status: "all", topic: "" },
      });
    });
  });

  it("opens the problem detail rather than the legacy fix alias", async () => {
    renderSearch();

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "triangle" },
    });
    fireEvent.click(await screen.findByText("ALG-1"));

    await waitFor(() => {
      expect(screen.getByTestId("location").textContent).toBe("/problem/ALG-1");
    });
  });

  it("uses the Scout Thinking Orb instead of the old compass in Scout commands", () => {
    renderSearch();

    for (const label of ["Scout conversations", "Open Scout"]) {
      const row = screen.getByText(label).closest(".v2-search__row");
      expect(row).toBeTruthy();
      expect(row.querySelector(".lucide-compass")).toBeNull();
      expect(
        row.querySelector(
          ".v2-search__cmd-icon .v2-thinking-orb-fallback, .v2-search__cmd-icon .v2-nav-orb",
        ),
      ).toBeTruthy();
    }
  });

  it("shows workspace and appearance commands in the empty palette", () => {
    renderSearch();

    expect(screen.getByText("Collapse sidebar")).toBeTruthy();
    expect(screen.getByText("Use dark theme")).toBeTruthy();
    expect(screen.getByText("Increase contrast")).toBeTruthy();
    expect(screen.getByText("Go to")).toBeTruthy();
  });

  it("navigates from a command and closes the palette", async () => {
    renderSearch();

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "inventory" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /Inventory/i }));

    await waitFor(() => {
      expect(screen.getByTestId("location").textContent).toBe("/inventory");
    });
  });

  it("dispatches the sidebar and save-draft commands", async () => {
    const onToggle = vi.fn();
    const onSave = vi.fn();
    window.addEventListener("prose:toggle-sidebar", onToggle);
    window.addEventListener("prose:save-draft", onSave);

    renderSearch("/write");
    fireEvent.click(screen.getByText("Save to Drafts"));
    fireEvent.click(screen.getByText("Collapse sidebar"));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onToggle).toHaveBeenCalledTimes(1));
    window.removeEventListener("prose:toggle-sidebar", onToggle);
    window.removeEventListener("prose:save-draft", onSave);
  });

  it("changes the theme and contrast from commands", async () => {
    renderSearch();

    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "dark theme" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /Use dark theme/i }));
    await waitFor(() => expect(window.localStorage.getItem("prose:theme")).toBe("dark"));

    window.dispatchEvent(new Event("prose:open-search"));
    fireEvent.change(screen.getByRole("combobox", { name: "Search" }), {
      target: { value: "increase contrast" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /Increase contrast/i }));
    await waitFor(() => {
      const stored = JSON.parse(
        window.localStorage.getItem("prose:v2-appearance") || "{}",
      );
      expect(stored.dark?.contrast).toBe(35);
    });
  });
});
