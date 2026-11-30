import { describe, expect, it } from "vitest";

import { normalizeIsoDate } from "@/lib/utils";

describe("normalizeIsoDate", () => {
  it("repairs a year the date input clobbered while typing", () => {
    // Typing "2026" into <input type="date"> can commit an intermediate
    // keystroke as 0026; the six-digit 002026 artifact is reported too.
    expect(normalizeIsoDate("0026-11-04")).toBe("2026-11-04");
    expect(normalizeIsoDate("002026-11-04")).toBe("2026-11-04");
    expect(normalizeIsoDate("0002-01-09")).toBe("2002-01-09");
    expect(normalizeIsoDate("26-11-04")).toBe("2026-11-04");
  });

  it("leaves valid dates and non-date strings untouched", () => {
    expect(normalizeIsoDate("2026-11-04")).toBe("2026-11-04");
    expect(normalizeIsoDate("2099-01-01")).toBe("2099-01-01");
    expect(normalizeIsoDate("")).toBe("");
    expect(normalizeIsoDate("banana")).toBe("banana");
    expect(normalizeIsoDate("2026-11-04T10:30:00.000Z")).toBe(
      "2026-11-04T10:30:00.000Z",
    );
  });
});
