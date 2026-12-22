// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { GREETINGS, GREETING_BUCKETS, WILDCARD_BUCKET } from "../v2/data/greetings.js";
import {
  WILDCARD_SHARE,
  bucketForHour,
  chooseSource,
  daysMatch,
  formatGreeting,
  isGreetingEligible,
  pickGreeting,
} from "../v2/lib/greeting.js";

const storageKey = (userId) => `prose:greeting:v1:${userId}`;

/* Local dates: November 2026 starts on a Sunday, so the 9th is a Monday,
   the 14th a Saturday and the 15th a Sunday. */
const at = (day, hour, minute = 0) => new Date(2026, 10, day, hour, minute, 0, 0);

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
});

describe("greeting dataset", () => {
  it("ships 700 complete entries, 100 per bucket", () => {
    expect(GREETINGS).toHaveLength(700);
    expect(new Set(GREETINGS.map((entry) => entry.id)).size).toBe(700);

    for (const bucket of [...GREETING_BUCKETS, WILDCARD_BUCKET]) {
      expect(GREETINGS.filter((entry) => entry.bucket === bucket)).toHaveLength(100);
    }

    for (const entry of GREETINGS) {
      expect(entry.id.startsWith(`${entry.bucket}-`)).toBe(true);
      expect(typeof entry.days).toBe("string");
      expect(entry.text).toContain("{name}");
    }
  });

  it("keeps the published day tags on the day-restricted lines", () => {
    expect(GREETINGS.find((entry) => entry.id === "predawn-091").days).toBe("mon");
    expect(GREETINGS.find((entry) => entry.id === "predawn-092").days).toBe("fri");
    expect(GREETINGS.find((entry) => entry.id === "night-094").days).toBe("sun");
    expect(GREETINGS.find((entry) => entry.id === "night-095").days).toBe("weekday");
    expect(GREETINGS.find((entry) => entry.id === "night-096").days).toBe("weekend");
    expect(GREETINGS.find((entry) => entry.id === "wildcard-092").days).toBe("tue");
    expect(GREETINGS.find((entry) => entry.id === "wildcard-098").days).toBe("weekday");
    expect(GREETINGS.find((entry) => entry.id === "wildcard-099").days).toBe("weekend");
  });
});

describe("time buckets", () => {
  it("uses inclusive lower bounds and exclusive upper bounds", () => {
    expect(bucketForHour(0)).toBe("predawn");
    expect(bucketForHour(4)).toBe("predawn");
    expect(bucketForHour(5)).toBe("early");
    expect(bucketForHour(8)).toBe("early");
    expect(bucketForHour(9)).toBe("late_am");
    expect(bucketForHour(11)).toBe("late_am");
    expect(bucketForHour(12)).toBe("afternoon");
    expect(bucketForHour(16)).toBe("afternoon");
    expect(bucketForHour(17)).toBe("evening");
    expect(bucketForHour(20)).toBe("evening");
    expect(bucketForHour(21)).toBe("night");
    expect(bucketForHour(23)).toBe("night");
  });
});

describe("local calendar days", () => {
  it("compares the browser's own weekday, not a UTC one", () => {
    const monday = at(9, 10);
    const saturday = at(14, 10);
    const sunday = at(15, 10);

    expect(daysMatch("any", monday)).toBe(true);
    expect(daysMatch("weekday", monday)).toBe(true);
    expect(daysMatch("weekend", monday)).toBe(false);
    expect(daysMatch("mon", monday)).toBe(true);
    expect(daysMatch("tue", monday)).toBe(false);
    expect(daysMatch("sat", saturday)).toBe(true);
    expect(daysMatch("sat", sunday)).toBe(false);
    expect(daysMatch("weekend", sunday)).toBe(true);
  });

  it("requires both the time bucket and the day to match", () => {
    const saturdayPredawn = GREETINGS.find((entry) => entry.id === "predawn-093");

    expect(isGreetingEligible(saturdayPredawn, at(14, 2))).toBe(true);
    expect(isGreetingEligible(saturdayPredawn, at(15, 2))).toBe(false);
    expect(isGreetingEligible(saturdayPredawn, at(14, 10))).toBe(false);
  });

  it("makes wildcards eligible at any hour but still honours their days", () => {
    const anyHour = GREETINGS.find((entry) => entry.id === "wildcard-001");
    const sundayOnly = GREETINGS.find((entry) => entry.id === "wildcard-097");

    expect(isGreetingEligible(anyHour, at(9, 3))).toBe(true);
    expect(isGreetingEligible(anyHour, at(9, 15))).toBe(true);
    expect(isGreetingEligible(sundayOnly, at(15, 23))).toBe(true);
    expect(isGreetingEligible(sundayOnly, at(14, 23))).toBe(false);
  });
});

describe("name formatting", () => {
  it("substitutes the first name or removes the placeholder cleanly", () => {
    expect(formatGreeting("Late night session, {name}?", "Ada")).toBe("Late night session, Ada?");
    expect(formatGreeting("Late night session, {name}?", "")).toBe("Late night session?");
    expect(formatGreeting("Night mode, naturally, {name}.", undefined)).toBe(
      "Night mode, naturally.",
    );
    expect(formatGreeting("Ready when you are, {name}.", null)).toBe("Ready when you are.");
  });
});

describe("selection", () => {
  it("splits draws 80% bucket / 20% wildcard", () => {
    expect(WILDCARD_SHARE).toBe(0.2);
    expect(chooseSource("early", () => 0)).toBe(WILDCARD_BUCKET);
    expect(chooseSource("early", () => 0.199)).toBe(WILDCARD_BUCKET);
    expect(chooseSource("early", () => 0.2)).toBe("early");
    expect(chooseSource("early", () => 0.99)).toBe("early");
  });

  it("draws without replacement from the bucket queue", () => {
    const userId = "queue-user";
    const now = at(9, 10);

    const first = pickGreeting({ userId, firstName: "Ada", now, random: () => 0.4 });
    const second = pickGreeting({ userId, firstName: "Ada", now, random: () => 0.4 });

    expect(first.id).toMatch(/^late_am-/);
    expect(second.id).toMatch(/^late_am-/);
    expect(second.id).not.toBe(first.id);
  });

  it("chooses the least recently displayed line when history covers the pool", () => {
    const userId = "history-user";
    const history = GREETINGS.filter((entry) => entry.bucket === "predawn").map(
      (entry) => entry.id,
    );
    window.localStorage.setItem(
      storageKey(userId),
      JSON.stringify({ queues: {}, history }),
    );

    const picked = pickGreeting({ userId, firstName: "Ada", now: at(9, 2), random: () => 0.5 });
    expect(picked.id).toBe("predawn-001");
  });

  it("keeps selecting when storage throws", () => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem() {
          throw new Error("storage blocked");
        },
        setItem() {
          throw new Error("storage blocked");
        },
      },
    });

    const first = pickGreeting({ userId: "blocked-user", firstName: "", now: at(9, 10), random: () => 0.9 });
    const second = pickGreeting({ userId: "blocked-user", firstName: "", now: at(9, 10), random: () => 0.9 });

    expect(first.text).not.toMatch(/\{name\}|undefined|null/);
    expect(second.id).not.toBe(first.id);
  });
});
