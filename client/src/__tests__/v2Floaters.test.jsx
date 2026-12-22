// @vitest-environment jsdom
//
// Phone floating actions: the old Review shortcut is gone, and Scout stays
// behind its hard-off gate.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import Floaters from "../v2/shell/Floaters.jsx";
import { scoutUiEnabled } from "../utils/scoutPrefs.js";

expect.extend(jestDomMatchers);
afterEach(cleanup);
beforeEach(() => { window.localStorage.clear(); });

describe("phone floating actions", () => {
  it("never renders the old Review shortcut, even when a caller passes its handler", () => {
    const onReview = vi.fn();
    render(
      <Floaters
        onReview={onReview}
        onScout={() => {}}
        scoutOpen={false}
        scoutEnabled={true}
      />,
    );

    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
    expect(document.querySelector(".v2-fl.round")).toBeNull();
    expect(screen.getByRole("button", { name: "Scout" })).toBeInTheDocument();
    expect(onReview).not.toHaveBeenCalled();
  });

  it("still keeps Scout hidden when its gate is off", () => {
    const { container } = render(
      <Floaters onScout={() => {}} scoutOpen={false} scoutEnabled={false} />,
    );

    expect(container.firstChild).toBeNull();
    expect(screen.queryByLabelText("Scout")).toBeNull();
  });

  it("fires the Scout control when the gate is explicitly on", () => {
    const onScout = vi.fn();
    render(
      <Floaters onScout={onScout} scoutOpen={false} scoutEnabled={true} />,
    );

    const scout = screen.getByRole("button", { name: "Scout" });
    expect(scout).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(scout);
    expect(onScout).toHaveBeenCalledTimes(1);
  });

  it("shows the open dock thread pill as selected before the thread list loads", () => {
    render(
      <Floaters
        onScout={() => {}}
        scoutOpen
        scoutEnabled
        dockThreadId="t-new"
      />,
    );

    act(() => {
      window.dispatchEvent(new CustomEvent("prose:scout-active", { detail: { id: "t-new" } }));
    });

    const pill = document.querySelector(".v2-fl-thread-open");
    expect(pill).toHaveTextContent("Scout chat");
    expect(pill.closest(".v2-fl-thread")).toHaveClass("on");
    expect(screen.getByRole("button", { name: "Scout" })).not.toHaveClass("on");
  });

  it("shows up to three recent chats oldest to newest before the Scout and History buttons", () => {
    render(<Floaters onScout={() => {}} scoutOpen={false} scoutEnabled />);
    act(() => {
      for (const id of ["t-a", "t-b", "t-c", "t-d"]) {
        window.dispatchEvent(new CustomEvent("prose:scout-active", { detail: { id } }));
      }
    });
    const pills = Array.from(document.querySelectorAll(".v2-fl-thread"));
    expect(pills.map((node) => node.dataset.threadId)).toEqual(["t-b", "t-c", "t-d"]);
    const order = Array.from(document.querySelector(".v2-floaters").children).map((node) => (
      node.classList.contains("v2-fl-thread") ? "thread"
        : node.classList.contains("v2-fl--scout") ? "scout"
          : node.classList.contains("v2-fl-history") ? "history" : "other"
    ));
    expect(order).toEqual(["thread", "thread", "thread", "scout", "history"]);
  });

  it("keeps an existing recent pill in place on open and bumps it only when a message is sent", () => {
    window.localStorage.setItem("prose.scout.recentThreads", JSON.stringify(["t-a", "t-b", "t-c"]));
    render(<Floaters onScout={() => {}} scoutOpen={false} scoutEnabled />);
    const order = () => Array.from(document.querySelectorAll(".v2-fl-thread")).map((node) => node.dataset.threadId);
    expect(order()).toEqual(["t-a", "t-b", "t-c"]);

    act(() => {
      window.dispatchEvent(new CustomEvent("prose:scout-active", { detail: { id: "t-a" } }));
    });
    expect(order()).toEqual(["t-a", "t-b", "t-c"]);

    act(() => {
      window.dispatchEvent(new CustomEvent("prose:scout-message-sent", { detail: { id: "t-a" } }));
    });
    expect(order()).toEqual(["t-b", "t-c", "t-a"]);
  });

  it("removes an x-ed out recent chat without replacing it", () => {
    render(<Floaters onScout={() => {}} scoutOpen={false} scoutEnabled />);
    act(() => {
      for (const id of ["t-a", "t-b", "t-c"]) {
        window.dispatchEvent(new CustomEvent("prose:scout-active", { detail: { id } }));
      }
    });
    const first = document.querySelector(".v2-fl-thread");
    fireEvent.click(first.querySelector(".v2-fl-thread-x"));
    expect(Array.from(document.querySelectorAll(".v2-fl-thread")).map((node) => node.dataset.threadId))
      .toEqual(["t-b", "t-c"]);
    expect(JSON.parse(window.localStorage.getItem("prose.scout.recentThreads"))).toEqual(["t-b", "t-c"]);
  });

  it("keeps a newly created chat out of the bottom row until the popup closes", () => {
    const { rerender } = render(
      <Floaters onScout={() => {}} scoutOpen scoutEnabled dockThreadId="t-new" />,
    );
    act(() => {
      window.dispatchEvent(new CustomEvent("prose:scout-active", { detail: { id: "t-new", created: true } }));
    });
    expect(document.querySelector(".v2-fl-thread")).toBeNull();
    rerender(<Floaters onScout={() => {}} scoutOpen={false} scoutEnabled dockThreadId="t-new" />);
    expect(document.querySelector(".v2-fl-thread")).toHaveAttribute("data-thread-id", "t-new");
  });

  it("moves the open chat into the bottom row on minimize and removes it on close", () => {
    render(<Floaters onScout={() => {}} scoutOpen={false} scoutEnabled />);
    act(() => {
      window.dispatchEvent(new CustomEvent("prose:scout-active", { detail: { id: "t-1" } }));
      window.dispatchEvent(new CustomEvent("prose:scout-dock-close", { detail: { id: "t-1", mode: "minimize" } }));
    });
    expect(document.querySelector(".v2-fl-thread")).toHaveAttribute("data-thread-id", "t-1");
    act(() => {
      window.dispatchEvent(new CustomEvent("prose:scout-dock-close", { detail: { id: "t-1", mode: "dismiss" } }));
    });
    expect(document.querySelector(".v2-fl-thread")).toBeNull();
  });

  it("routes the phone New chat action on an open Scout chat through onScout", () => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query === "(max-width: 600px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
    const onScout = vi.fn();
    render(
      <Floaters
        onScout={onScout}
        scoutOpen={false}
        scoutEnabled={true}
        scoutPage
        hasScoutThread
        currentThreadId="t-1"
      />,
    );

    const action = screen.getByRole("button", { name: "New chat" });
    fireEvent.click(action);
    expect(onScout).toHaveBeenCalledTimes(1);
    delete window.matchMedia;
  });
});
