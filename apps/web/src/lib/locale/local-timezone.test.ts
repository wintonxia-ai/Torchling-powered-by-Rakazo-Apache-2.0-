import { describe, expect, it, vi } from "vitest";
import { timezoneLabel, timezoneOptions } from "./local-timezone.js";

const winter = new Date("2026-01-15T12:00:00Z");
const summer = new Date("2026-07-15T12:00:00Z");

describe("timezoneOptions", () => {
  it("pins common places and gives every runtime zone a distinct Chinese name with a UTC offset", () => {
    const options = timezoneOptions("Asia/Shanghai", "zh-CN", winter);
    expect(options.slice(0, 7).map(({ label }) => label)).toEqual([
      "UTC+08:00 · 中国（上海/北京）",
      "UTC+08:00 · 中国香港",
      "UTC+08:00 · 中国澳门",
      "UTC+08:00 · 中国台北",
      "UTC+08:00 · 新加坡",
      "UTC+09:00 · 日本（东京）",
      "UTC+09:00 · 韩国（首尔）",
    ]);
    expect(new Set(options.map(({ value }) => value))).toEqual(
      new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]),
    );
    const labels = options.map(({ label }) => label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const label of labels) {
      expect(label).toMatch(/^UTC[+-]\d\d:\d\d · \p{Script=Han}/u);
      expect(label.slice(9)).not.toMatch(/[a-z_]/i);
    }
    expect(labels).toContain("UTC+05:00 · 亚洲 · 克孜洛尔达");
    expect(labels).toContain("UTC+11:00 · 亚洲 · 中科雷姆斯克");
    expect(labels).toContain("UTC+00:00 · 协调世界时");
    const others = labels.slice(labels.indexOf("UTC+00:00 · 协调世界时") + 1);
    const offsets = others.map((label) => Number(label.slice(3, 9).replace(":", "")));
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
  });

  it("uses the actual date for daylight saving and honors fractional offsets", () => {
    expect(timezoneLabel("Europe/London", "zh-CN", winter)).toBe("UTC+00:00 · 英国（伦敦）");
    expect(timezoneLabel("Europe/London", "zh-CN", summer)).toBe("UTC+01:00 · 英国（伦敦）");
    expect(timezoneLabel("America/New_York", "zh-CN", winter)).toBe("UTC-05:00 · 美国（纽约）");
    expect(timezoneLabel("America/New_York", "zh-CN", summer)).toBe("UTC-04:00 · 美国（纽约）");
    expect(timezoneLabel("Asia/Kathmandu", "zh-CN", winter)).toContain("UTC+05:45");
    expect(timezoneLabel("Etc/GMT+5", "zh-CN", winter)).toBe("UTC-05:00 · 固定偏移");
  });

  it("retains the exact saved ID when it is absent from the browser list", () => {
    vi.spyOn(Intl, "supportedValuesOf").mockReturnValue(["Asia/Shanghai", "Asia/Tokyo"]);
    const options = timezoneOptions("PRC", "zh-CN", winter);
    expect(options[0]).toMatchObject({ value: "PRC", label: "UTC+08:00 · 中国（上海/北京）" });
    expect(options.map(({ value }) => value)).toEqual(["PRC", "Asia/Tokyo", "UTC"]);
    expect(timezoneOptions("Unknown/New_Zone", "zh-CN", winter)).toContainEqual(
      expect.objectContaining({ value: "Unknown/New_Zone", label: "当前时区（设备不支持）" }),
    );
    expect(timezoneOptions("Asia/Shanghai", "en", winter)).toContainEqual(
      expect.objectContaining({ value: "Asia/Shanghai", label: "UTC+08:00 · Shanghai" }),
    );
  });
});
