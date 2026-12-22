import React from "react";
// @vitest-environment jsdom
//
// Organizer wave controls are exercised here, not just rendered: inventory
// search/views and the review completion state.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const PROBLEMS = [
  { id: 'AU-0014', displayId: 'AU-0014', latex: 'Two weights $a$ and $b$ satisfy $3a + 2b = 31$.', topics: ['Algebra'], stage: 'Needs a fix', rating: 1742, authorId: 'u1', author: { firstName: 'Akilan', initials: 'AP' }, createdAt: '2026-10-29' },
  { id: 'AU-0012', displayId: 'AU-0012', latex: 'A frog jumps $\\pm 1$ or $\\pm 2$ from 0.', topics: ['Algebra'], stage: 'Needs a fix', rating: 1318, authorId: 'u1', author: { firstName: 'Akilan', initials: 'AP' }, createdAt: '2026-10-28' },
  { id: 'ML-0021', displayId: 'ML-0021', latex: 'Incircle of a 13-14-15 triangle.', topics: ['Geometry'], stage: 'Needs a fix', rating: 1586, authorId: 'u2', author: { firstName: 'Maya', initials: 'ML' }, createdAt: '2026-10-28' },
  { id: 'CP-0031', displayId: 'CP-0031', latex: 'Positive $n \\le 50$ with exactly three factors.', topics: ['Number Theory'], stage: 'Draft', rating: 1204, authorId: 'u3', author: { firstName: 'Chloe', initials: 'CP' }, createdAt: '2026-10-27' },
  { id: 'DR-0007', displayId: 'DR-0007', latex: 'Twelve cards, and no suit is missing.', topics: ['Combinatorics'], stage: 'Draft', rating: 1477, authorId: 'u4', author: { firstName: 'David', initials: 'DR' }, createdAt: '2026-10-27' },
  { id: 'AU-0022', displayId: 'AU-0022', latex: 'The tangent at $A$ meets $BC$ at $P$.', topics: ['Geometry'], stage: 'Draft', rating: 1155, authorId: 'u1', author: { firstName: 'Akilan', initials: 'AP' }, createdAt: '2026-10-26' },
  { id: 'RM-0019', displayId: 'RM-0019', latex: 'Positive integers with $x^2 + y^2 = 5xy - 9$.', topics: ['Algebra'], stage: 'Resolved', rating: 1891, authorId: 'u5', author: { firstName: 'Rohan', initials: 'RM' }, createdAt: '2026-10-26' },
  { id: 'SA-0004', displayId: 'SA-0004', latex: 'Remainder of $2^{20} + 1$ modulo 41.', topics: ['Number Theory'], stage: 'Resolved', rating: 1633, authorId: 'u6', author: { firstName: 'Sofia', initials: 'SA' }, createdAt: '2026-10-25' },
  { id: 'ALG-0042', displayId: 'ALG-0042', latex: 'Sum of the roots of $x^2 - 7x + 11 = 0$.', topics: ['Algebra'], stage: 'Ready', rating: 1508, authorId: 'u1', author: { firstName: 'Akilan', initials: 'AP' }, createdAt: '2026-10-25' },
  { id: 'GEO-0008', displayId: 'GEO-0008', latex: 'Tangent lengths in an acute triangle.', topics: ['Geometry'], stage: 'Ready', rating: 1764, authorId: 'u2', author: { firstName: 'Maya', initials: 'ML' }, createdAt: '2026-10-24' },
  { id: 'EB-0011', displayId: 'EB-0011', latex: 'A square and a triangle share side 6.', topics: ['Geometry'], stage: 'Ready', rating: 1429, authorId: 'u7', author: { firstName: 'Ethan', initials: 'EB' }, createdAt: '2026-10-24' },
  { id: 'AU-0003', displayId: 'AU-0003', latex: 'Zeros at the end of 100!', topics: ['Number Theory'], stage: 'Published', rating: 1956, authorId: 'u1', author: { firstName: 'Akilan', initials: 'AP' }, createdAt: '2026-10-23' },
  { id: 'CP-0009', displayId: 'CP-0009', latex: 'Lattice points on $x^2 + y^2 = 25$.', topics: ['Combinatorics'], stage: 'Published', rating: 1672, authorId: 'u3', author: { firstName: 'Chloe', initials: 'CP' }, createdAt: '2026-10-22' },
  { id: 'NT-0016', displayId: 'NT-0016', latex: 'Remainder when $3^{40}$ is divided by 13.', topics: ['Number Theory'], stage: 'Published', rating: 1847, authorId: 'u5', author: { firstName: 'Rohan', initials: 'RM' }, createdAt: '2026-10-22' },
];

const { get, peek } = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: [] })),
  peek: vi.fn(),
}));
vi.mock("../utils/api.js", () => ({ default: { get, peek } }));
vi.mock("../utils/DemoContext.jsx", () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock("../utils/AuthContext.jsx", () => ({
  useAuth: () => ({ user: { id: "u1", name: "Arpit Uppal", combinedElo: 1623 } }),
}));

import Inventory from "../v2/pages/Inventory.jsx";
import Review from "../v2/pages/Review.jsx";

expect.extend(jestDomMatchers);
afterEach(cleanup);

beforeEach(() => {
  get.mockReset();
  peek.mockReset();
  peek.mockReturnValue(null);
  get.mockResolvedValue({ data: PROBLEMS });
  // The growth switch is a stored preference; a test that turns it off must
  // not hide the History region from the next one where storage is real.
  window.localStorage?.clear();
});

const setGrowthGraph = (open) => {
  fireEvent.click(screen.getByRole("button", { name: "Display options" }));
  const toggle = screen.getByRole("switch", { name: /Growth graph/ });
  if (toggle.getAttribute("aria-checked") !== String(open)) fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "Display options" }));
};

describe("organizer wave controls", () => {
  it("paints inventory from the route cache without a second problems read", async () => {
    peek.mockImplementation((url, config) =>
      config?.params?.stage === "Archived"
        ? { data: [] }
        : { data: PROBLEMS }
    );
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));
    expect(get).not.toHaveBeenCalledWith(
      "/problems",
      expect.objectContaining({ params: { limit: 250 } }),
    );
  });

  it("filters inventory rows and clears the query", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));
    expect(screen.getByText("AU-0014")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search inventory"), { target: { value: "triangle" } });
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(3));
    expect(screen.getByText("ML-0021")).toBeInTheDocument();
    expect(screen.queryByText("AU-0014")).toBeNull();

    fireEvent.click(screen.getByLabelText("Clear search"));
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));

    expect(screen.queryByRole("button", { name: /^Views$/ })).toBeNull();
    expect(screen.queryByLabelText("Inventory views")).toBeNull();
  });

  it("keeps the four status scopes in Filter and filters to each", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));

    expect(screen.queryByRole("group", { name: "Problem scopes" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^All \(14\)$/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Filter problems" }));
    const view = screen.getByLabelText("Filter by view");
    expect(view).toHaveValue("all");

    fireEvent.change(view, { target: { value: "ready" } });
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(3));
    expect(screen.getByLabelText("Filter by view")).toHaveValue("ready");
    expect(screen.getByRole("button", { name: "Remove view filter: Ready" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter by view"), { target: { value: "needsFix" } });
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(3));
    expect(screen.getByLabelText("Filter by view")).toHaveValue("needsFix");
    expect(screen.getByRole("button", { name: "Remove view filter: Needs a fix" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter by view"), { target: { value: "all" } });
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));
    expect(screen.getByLabelText("Filter by view")).toHaveValue("all");
    expect(screen.queryByRole("button", { name: /^Remove view filter:/ })).toBeNull();
  });

  it("allows only one inventory menu to be open at a time", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));

    const filter = screen.getByRole("button", { name: "Filter problems" });
    const display = screen.getByRole("button", { name: "Display options" });

    fireEvent.click(filter);
    expect(filter).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: "Filter problems" })).toBeInTheDocument();

    fireEvent.click(display);
    expect(filter).toHaveAttribute("aria-expanded", "false");
    expect(display).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("dialog", { name: "Filter problems" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Display options" })).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(display).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog", { name: "Display options" })).toBeNull();
  });

  it("filters by several tags with any/all matching", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));

    fireEvent.click(screen.getByRole("button", { name: "Filter problems" }));
    expect(screen.queryByRole("checkbox", { name: "Algebra" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Search tags"), { target: { value: "alge" } });
    fireEvent.click(within(screen.getByRole("listbox", { name: "Tag suggestions" })).getByRole("option", { name: "Algebra" }));

    fireEvent.change(screen.getByLabelText("Search tags"), { target: { value: "geom" } });
    fireEvent.click(within(screen.getByRole("listbox", { name: "Tag suggestions" })).getByRole("option", { name: "Geometry" }));

    // Any: the union of problems carrying either tag.
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(8));
    expect(screen.getByRole("button", { name: "Remove tag Algebra" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove tag Geometry" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All tags" }));

    // All: nothing carries both Algebra and Geometry in this fixture.
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(0));
    expect(screen.getByText(/No problems match those filters/)).toBeInTheDocument();
  });

  it("searches a long tag list instead of rendering every tag at once", async () => {
    const tags = Array.from({ length: 50 }, (_, index) => `Tag ${String(index + 1).padStart(2, "0")}`);
    get.mockResolvedValueOnce({
      data: [
        {
          id: "LONG-1",
          displayId: "LONG-1",
          latex: "A problem with a long tag list.",
          tags,
          stage: "Draft",
          rating: 1300,
          authorId: "u1",
          createdAt: "2026-10-01",
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Filter problems" }));

    const tagList = within(screen.getByRole("listbox", { name: "Tag suggestions" }));
    expect(tagList.getAllByRole("option")).toHaveLength(6);
    expect(screen.getByText(/more — keep typing/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search tags"), { target: { value: "Tag 42" } });
    fireEvent.click(within(screen.getByRole("listbox", { name: "Tag suggestions" })).getByRole("option", { name: "Tag 42" }));

    expect(screen.getByRole("button", { name: "Remove tag Tag 42" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove tag Tag 42" }));
    expect(screen.queryByRole("button", { name: "Remove tag Tag 42" })).toBeNull();
  });

  it("renders New problem as a flat action without an inline icon offset", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    const button = screen.getByRole("button", { name: "New problem" });
    expect(button).toHaveClass("v2-invx-new");
    const icon = button.querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon).not.toHaveAttribute("style");
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("opens Bank stats with grouped topic, difficulty, and stage counts", async () => {
    get.mockResolvedValueOnce({
      data: [
        { id: "S-1", displayId: "S-1", latex: "One.", topics: ["Algebra"], difficulty: "4", stage: "Idea", createdAt: "2026-10-01" },
        { id: "S-2", displayId: "S-2", latex: "Two.", topics: ["Algebra", "Geometry"], difficulty: "4", stage: "Idea", createdAt: "2026-10-02" },
        { id: "S-3", displayId: "S-3", latex: "Three.", topics: ["Geometry"], difficulty: "8", stage: "Needs Review", createdAt: "2026-10-03" },
        { id: "S-4", displayId: "S-4", latex: "Four.", topics: ["Number Theory"], difficulty: "2", stage: "Hall of Fame", createdAt: "2026-10-04" },
        { id: "S-5", displayId: "S-5", latex: "Five.", stage: "Endorsed", createdAt: "2026-10-05" },
      ],
    });

    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(5));
    fireEvent.click(screen.getByRole("button", { name: "Bank stats" }));

    const dialog = screen.getByRole("dialog", { name: "Bank stats" });
    expect(within(dialog).getByText("5 problems in this workspace")).toBeInTheDocument();
    expect(within(dialog).getByText("By topic")).toBeInTheDocument();
    expect(within(dialog).getByText("By difficulty")).toBeInTheDocument();
    expect(within(dialog).getByText("By stage")).toBeInTheDocument();

    const rows = [...dialog.querySelectorAll(".v2-invx-bankstats__row")].map((row) => ({
      label: row.querySelector(".v2-invx-bankstats__label")?.textContent,
      count: row.querySelector(".v2-invx-bankstats__count")?.textContent,
    }));
    expect(rows).toEqual(expect.arrayContaining([
      { label: "Algebra", count: "2" },
      { label: "Geometry", count: "2" },
      { label: "Number Theory", count: "1" },
      { label: "2/10", count: "1" },
      { label: "4/10", count: "2" },
      { label: "8/10", count: "1" },
      { label: "Unrated", count: "1" },
      { label: "Draft", count: "2" },
      { label: "Needs a fix", count: "1" },
      { label: "Published", count: "1" },
      { label: "Ready", count: "1" },
    ]));

    fireEvent.click(within(dialog).getByRole("button", { name: "Close bank stats" }));
    expect(screen.queryByRole("dialog", { name: "Bank stats" })).toBeNull();
  });

  it("renders growth as a dated stacked history instead of weekly columns", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));

    // A desk with no saved choice starts with the graph closed.
    expect(screen.queryByRole("region", { name: "History" })).toBeNull();
    setGrowthGraph(true);

    const history = await screen.findByRole("region", { name: "History" });
    expect(history).not.toHaveTextContent("Growth by status over time");
    expect(history.querySelectorAll(".v2-invx-history-chart svg path")).toHaveLength(5);
    expect(within(history).getByText("Published")).toBeInTheDocument();
    expect(document.querySelector(".v2-invx-growth__col")).toBeNull();

    setGrowthGraph(false);
    expect(screen.queryByRole("region", { name: "History" })).toBeNull();
  });

  it("shows the nearest date and every status count on chart hover", async () => {
    get.mockImplementation((url, options) => Promise.resolve({
      data: options?.params?.stage === "Archived" ? [] : PROBLEMS,
    }));
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));
    setGrowthGraph(true);

    const history = await screen.findByRole("region", { name: "History" });
    const plot = history.querySelector(".v2-invx-history-chart__plot");
    expect(plot).not.toBeNull();
    vi.spyOn(plot, "getBoundingClientRect").mockReturnValue({
      left: 100,
      width: 800,
      right: 900,
      top: 0,
      bottom: 132,
      height: 132,
      x: 100,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.pointerMove(plot, { clientX: 100, clientY: 60, pointerId: 1 });
    await waitFor(() =>
      expect(history.querySelector(".v2-invx-history-chart__tip")).not.toBeNull()
    );
    let tip = history.querySelector(".v2-invx-history-chart__tip");
    expect(tip.querySelector(".v2-invx-history-chart__tip-date")).toHaveTextContent(
      new Date("2026-10-22").toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    );
    expect(tip.querySelectorAll(".v2-invx-history-chart__tip-stat")).toHaveLength(7);
    ["Published", "Draft", "In review", "Needs a fix", "Resolved", "Ready", "Archived"].forEach(
      (label) => expect(tip).toHaveTextContent(label)
    );
    expect(tip.querySelector(".v2-invx-history-chart__tip-total b")).toHaveTextContent("2");

    fireEvent.pointerMove(plot, { clientX: 900, clientY: 60, pointerId: 1 });
    await waitFor(() =>
      expect(history.querySelector(".v2-invx-history-chart__tip-date")).toHaveTextContent(
        new Date("2026-10-29").toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      )
    );
    tip = history.querySelector(".v2-invx-history-chart__tip");
    expect(tip.querySelector(".v2-invx-history-chart__tip-total b")).toHaveTextContent("14");

    fireEvent.pointerLeave(plot);
    await waitFor(() =>
      expect(history.querySelector(".v2-invx-history-chart__tip")).toBeNull()
    );
  });

  it("collapses extra tags into a +N badge", async () => {
    get.mockResolvedValueOnce({
      data: [
        {
          id: "T-1",
          displayId: "T-1",
          latex: "A heavily tagged problem.",
          topics: ["Algebra", "Geometry", "Combinatorics", "Number Theory", "Proof", "Puzzle", "Calculus", "Logic"],
          stage: "Draft",
          rating: 1500,
          createdAt: "2026-10-01",
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelector(".v2-invx-row")).toHaveTextContent("+7"));
    expect(document.querySelector(".v2-invx-row")).toHaveTextContent("Algebra");
  });

  it("reorders columns by dragging a header and saves the layout locally", async () => {
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));

    const heads = [...document.querySelectorAll(".v2-invx-head-cell")];
    const stageHead = heads.find((head) => head.textContent.startsWith("Stage"));
    const codeHead = heads.find((head) => head.textContent.startsWith("Code"));
    const dataTransfer = {
      data: {},
      setData(key, value) { this.data[key] = value; },
      getData(key) { return this.data[key]; },
    };

    fireEvent.dragStart(codeHead, { dataTransfer });
    fireEvent.drop(stageHead, { dataTransfer });

    await waitFor(() => {
      const labels = [...document.querySelectorAll(".v2-invx-head-cell .v2-invx-col-btn")].map((button) => button.textContent);
      expect(labels[0]).toContain("Code");
      expect(labels[1]).toContain("Stage");
    });
  });

  it("does not render a full-page review-complete surface at ?state=done", async () => {
    render(
      <MemoryRouter initialEntries={["/review?state=done"]}>
        <Review />
      </MemoryRouter>,
    );

    // Review is one decision on one problem; a submitted review returns to the
    // desk instead of taking over the page.
    expect(screen.queryByRole("heading", { name: "Review submitted" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Review next problem" })).toBeNull();
  });

  it("renders calm empty state with write link when inventory has zero problems", async () => {
    get.mockResolvedValueOnce({ data: [] });
    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("No problems yet.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Write a problem" })).toBeInTheDocument();
  });

describe("inventory view preferences", () => {
  // jsdom runs this file on an opaque origin, so it has no storage. Give the
  // page the browser's contract: same keys, same read/write behaviour.
  beforeAll(() => {
    if (window.localStorage) return;
    const store = new Map();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: (key) => store.delete(key),
        clear: () => store.clear(),
        key: (index) => [...store.keys()][index] ?? null,
        get length() {
          return store.size;
        },
      },
    });
  });

  it("keeps the growth graph switch and the column sort between visits", async () => {
    window.localStorage.clear();
    window.localStorage.setItem("prose:inventory_growth", "1");
    const view = () =>
      render(
        <MemoryRouter initialEntries={["/inventory"]}>
          <Inventory />
        </MemoryRouter>,
      );

    const first = view();
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));
    expect(document.querySelector(".v2-invx-history")).toBeTruthy();

    setGrowthGraph(false);
    await waitFor(() => expect(document.querySelector(".v2-invx-history")).toBeNull());
    expect(window.localStorage.getItem("prose:inventory_growth")).toBe("0");

    const codeHead = [...document.querySelectorAll(".v2-invx-col-btn")].find((button) =>
      button.textContent.startsWith("Code"),
    );
    fireEvent.click(codeHead);
    await waitFor(() =>
      expect(document.querySelector(".v2-invx-col-btn.is-active")?.textContent).toContain("Code"),
    );
    const firstRowAfterSort = document.querySelector(".v2-invx-row").textContent;

    first.unmount();

    view();
    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(14));

    expect(document.querySelector(".v2-invx-history")).toBeNull();
    expect(document.querySelector(".v2-invx-col-btn.is-active")?.textContent).toContain("Code");
    expect(document.querySelector(".v2-invx-row").textContent).toBe(firstRowAfterSort);
    window.localStorage.clear();
  });

  it("shows a problem with a diagram as text, without pulling the figure in", async () => {
    get.mockResolvedValue({
      data: [
        {
          ...PROBLEMS[0],
          id: "GB-0011",
          displayId: "GB-0011",
          latex:
            "Consider $\\triangle ABC$ with $AB = 1$.\n\\begin{tikzpicture}\n\\draw (0,0) circle (2);\n\\end{tikzpicture}",
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(1));
    expect(document.querySelector(".v2-invx-row .latex-tikz")).toBeNull();

    fireEvent.click(document.querySelector(".v2-invx-row"));

    const sheet = await screen.findByRole("dialog");
    expect(sheet.textContent).toContain("Consider");
    expect(sheet.textContent).not.toContain("tikzpicture");
    expect(sheet.querySelector(".latex-tikz")).toBeNull();
    expect(sheet.querySelector("img")).toBeNull();
  });
});

  it("counts the bank by Elo in the stats sheet", async () => {
    get.mockResolvedValue({
      data: [
        { ...PROBLEMS[0], id: "GB-0101", displayId: "GB-0101", rating: 1450 },
        { ...PROBLEMS[1], id: "GB-0102", displayId: "GB-0102", rating: 2350 },
      ],
    });

    render(
      <MemoryRouter initialEntries={["/inventory"]}>
        <Inventory />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.querySelectorAll(".v2-invx-row")).toHaveLength(2));

    const statsButton = [...document.querySelectorAll("button")].find((button) =>
      /bank stats/i.test(`${button.textContent} ${button.getAttribute("aria-label") || ""}`),
    );
    expect(statsButton).toBeTruthy();
    fireEvent.click(statsButton);

    const sheet = await screen.findByRole("dialog");
    const section = [...sheet.querySelectorAll("section")].find((node) =>
      /By Elo/.test(node.textContent),
    );
    expect(section).toBeTruthy();

    const bands = [...section.querySelectorAll(".v2-invx-bankstats__row")].map((row) => [
      row.querySelector(".v2-invx-bankstats__label").textContent,
      row.querySelector(".v2-invx-bankstats__count").textContent,
    ]);
    expect(bands).toEqual([
      ["1400–1599", "1"],
      ["2200–2399", "1"],
    ]);
  });
});
