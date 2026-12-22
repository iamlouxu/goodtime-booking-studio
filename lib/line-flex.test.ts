import { describe, expect, it } from "vitest";
import {
  buildBookingFlexCard,
  formatCompactPairingLineMessage,
  resolveStudioThemeColors,
} from "./line-flex";
import { parseBookingLineMessage } from "./line-reminder";

describe("resolveStudioThemeColors", () => {
  it("returns default theme colors when input is empty or invalid JSON", () => {
    const fallback = {
      primary: "#1f4d3a",
      accent: "#f2bac9",
      bg: "#faf6ee",
    };

    expect(resolveStudioThemeColors()).toEqual(fallback);
    expect(resolveStudioThemeColors(null)).toEqual(fallback);
    expect(resolveStudioThemeColors("{not-valid-json")).toEqual(fallback);
  });

  it("accepts valid JSON string or object and falls back per invalid field", () => {
    expect(
      resolveStudioThemeColors(
        JSON.stringify({
          primary: "#112233",
          accent: "not-a-hex",
          bg: "#ffffff",
        }),
      ),
    ).toEqual({
      primary: "#112233",
      accent: "#f2bac9",
      bg: "#ffffff",
    });

    expect(
      resolveStudioThemeColors({
        primary: "#abcdef",
        accent: "#123456",
        bg: "#654321",
      }),
    ).toEqual({
      primary: "#abcdef",
      accent: "#123456",
      bg: "#654321",
    });
  });
});

describe("buildBookingFlexCard", () => {
  it("builds flex card with mode-specific altText and fallback labels", () => {
    const pendingCard = buildBookingFlexCard({
      mode: "pending",
      shopName: "  ",
      date: "2026-12-23",
      time: "14:00",
      customerName: "",
      serviceSummary: null,
    });

    expect(pendingCard.type).toBe("flex");
    expect(pendingCard.altText).toBe("【Goodtime Studio】預約等待確認｜12/23 14:00");
    expect(pendingCard.contents.type).toBe("bubble");

    const serialized = JSON.stringify(pendingCard.contents);
    expect(serialized).toContain("貴賓");
    expect(serialized).toContain("一般預約");
    expect(serialized).toContain("2026.12.23（三）");
  });

  it("uses confirmed and reminder mode copy accurately", () => {
    const confirmed = buildBookingFlexCard({
      mode: "confirmed",
      shopName: "and.nail",
      date: "2026-12-25",
      time: "10:30",
      customerName: "林小姐",
      serviceSummary: "單色凝膠",
    });
    expect(confirmed.altText).toBe("【and.nail】預約成功！｜12/25 10:30");

    const reminder = buildBookingFlexCard({
      mode: "reminder",
      shopName: "and.nail",
      date: "2026-12-25",
      time: "10:30",
      customerName: "林小姐",
      serviceSummary: "單色凝膠",
    });
    expect(reminder.altText).toBe("【and.nail】明日預約提醒｜12/25 10:30");
  });
});

describe("formatCompactPairingLineMessage", () => {
  it("formats a message that parseBookingLineMessage can round-trip", () => {
    const text = formatCompactPairingLineMessage({
      shopName: "and.nail",
      date: "2026-01-09",
      time: "14:00",
      customerName: "林小姐",
    });

    expect(text).toBe("已送出 and.nail 預約申請（01/09 14:00 林小姐）");
    expect(parseBookingLineMessage(text)).toEqual({
      shopName: "and.nail",
      month: 1,
      day: 9,
      time: "14:00",
      customerName: "林小姐",
      phone: "",
    });
  });

  it("uses fallback labels when shopName or customerName is blank", () => {
    expect(
      formatCompactPairingLineMessage({
        shopName: " ",
        date: "2026-05-20",
        time: "11:00",
        customerName: "",
      }),
    ).toBe("已送出 工作室 預約申請（05/20 11:00 貴賓）");
  });
});
