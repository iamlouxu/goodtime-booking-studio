import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatReminderDateLabel,
  formatReminderMessage,
  getTomorrowTaipeiDateStr,
  normalizePhoneKey,
  normalizeTaiwanMobileStrict,
  parseBookingLineMessage,
  verifyLineSignature,
} from "./line-reminder";

describe("normalizeTaiwanMobileStrict", () => {
  it("normalizes standard Taiwan mobile numbers with spaces or hyphens", () => {
    expect(normalizeTaiwanMobileStrict("0922-111-222")).toBe("0922111222");
    expect(normalizeTaiwanMobileStrict("0922 111 222")).toBe("0922111222");
    expect(normalizeTaiwanMobileStrict("(0922)111-222")).toBe("0922111222");
  });

  it("normalizes +886 and +8860 prefixes", () => {
    expect(normalizeTaiwanMobileStrict("+886922111222")).toBe("0922111222");
    expect(normalizeTaiwanMobileStrict("+886 922-111-222")).toBe("0922111222");
    expect(normalizeTaiwanMobileStrict("+8860922111222")).toBe("0922111222");
  });

  it("rejects landlines, wrong lengths, repeated digits, and dummy numbers", () => {
    expect(normalizeTaiwanMobileStrict("02-23456789")).toBeNull();
    expect(normalizeTaiwanMobileStrict("092211122")).toBeNull();
    expect(normalizeTaiwanMobileStrict("09221112223")).toBeNull();
    expect(normalizeTaiwanMobileStrict("0911111111")).toBeNull();
    expect(normalizeTaiwanMobileStrict("0900000000")).toBeNull();
    expect(normalizeTaiwanMobileStrict("0912345678")).toBeNull();
    expect(normalizeTaiwanMobileStrict("0987654321")).toBeNull();
    expect(normalizeTaiwanMobileStrict("")).toBeNull();
  });
});

describe("normalizePhoneKey", () => {
  it("returns empty string for empty or nullish inputs", () => {
    expect(normalizePhoneKey()).toBe("");
    expect(normalizePhoneKey(null)).toBe("");
    expect(normalizePhoneKey("")).toBe("");
  });

  it("strips formatting and converts +886 prefixes", () => {
    expect(normalizePhoneKey("+886 912-345-678")).toBe("0912345678");
    expect(normalizePhoneKey("+8860912345678")).toBe("0912345678");
    expect(normalizePhoneKey("02-2345-6789")).toBe("0223456789");
  });
});

describe("parseBookingLineMessage", () => {
  it("parses compact 1-line pairing messages with full-width or half-width parentheses", () => {
    expect(
      parseBookingLineMessage("已送出 and.nail 預約申請（01/09 14:00 林小姐）"),
    ).toEqual({
      shopName: "and.nail",
      month: 1,
      day: 9,
      time: "14:00",
      customerName: "林小姐",
      phone: "",
    });

    expect(
      parseBookingLineMessage("已送出 Goodtime Studio 預約申請(9/5 9:30 王小明)"),
    ).toEqual({
      shopName: "Goodtime Studio",
      month: 9,
      day: 5,
      time: "09:30",
      customerName: "王小明",
      phone: "",
    });
  });

  it("parses legacy multi-line booking messages", () => {
    const legacy = [
      "【and.nail｜預約申請】",
      "預約日期：12/25",
      "預約時間：9:05",
      "姓名：陳小姐",
      "電話：+886 922-111-222",
    ].join("\r\n");

    expect(parseBookingLineMessage(legacy)).toEqual({
      shopName: "and.nail",
      month: 12,
      day: 25,
      time: "09:05",
      customerName: "陳小姐",
      phone: "0922111222",
    });
  });

  it("returns null for unrelated text or out-of-range date/time", () => {
    expect(parseBookingLineMessage("請問明天下午有空嗎？")).toBeNull();
    expect(
      parseBookingLineMessage("已送出 and.nail 預約申請（13/09 14:00 林小姐）"),
    ).toBeNull();
    expect(
      parseBookingLineMessage("已送出 and.nail 預約申請（01/09 25:00 林小姐）"),
    ).toBeNull();
  });
});

describe("verifyLineSignature", () => {
  async function signHmacBase64(body: string, secret: string): Promise<string> {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
    return Buffer.from(mac).toString("base64");
  }

  it("returns true for a valid HMAC-SHA256 signature", async () => {
    const body = JSON.stringify({ events: [{ type: "message" }] });
    const secret = "test-channel-secret";
    const signature = await signHmacBase64(body, secret);

    await expect(verifyLineSignature(body, signature, secret)).resolves.toBe(
      true,
    );
  });

  it("returns false for tampered body, wrong secret, or missing signature", async () => {
    const body = JSON.stringify({ events: [{ type: "message" }] });
    const secret = "test-channel-secret";
    const signature = await signHmacBase64(body, secret);

    await expect(
      verifyLineSignature(`${body} `, signature, secret),
    ).resolves.toBe(false);
    await expect(
      verifyLineSignature(body, signature, "wrong-secret"),
    ).resolves.toBe(false);
    await expect(verifyLineSignature(body, null, secret)).resolves.toBe(false);
    await expect(verifyLineSignature(body, "", secret)).resolves.toBe(false);
  });
});

describe("reminder date and message formatting", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("formats reminder date labels with Chinese weekday", () => {
    // 2026-12-23 is Wednesday (三)
    expect(formatReminderDateLabel("2026-12-23")).toBe("12/23（三）");
    expect(formatReminderDateLabel("invalid-date")).toBe("invalid-date");
  });

  it("formats reminder message with fallbacks for blank customerName and serviceSummary", () => {
    const msg = formatReminderMessage({
      customerName: "  ",
      date: "2026-12-23",
      time: "14:00",
      serviceSummary: "",
    });

    expect(msg).toContain("貴賓 您好！");
    expect(msg).toContain("預約日期｜12/23（三）");
    expect(msg).toContain("預約時間｜14:00");
    expect(msg).toContain("施作項目｜一般預約");
  });

  it("computes tomorrow's date in Asia/Taipei (UTC+8)", () => {
    vi.useFakeTimers();
    // 2026-12-22 17:00 UTC === 2026-12-23 01:00 UTC+8 -> tomorrow in Taipei is 2026-12-24
    vi.setSystemTime(new Date("2026-12-22T17:00:00Z"));
    expect(getTomorrowTaipeiDateStr()).toBe("2026-12-24");
  });
});
