import { canonicalTimeZone, timeZonePlace } from "@rakazo/core/device-timezone";
import { timezoneCities } from "./timezone-cities.js";

// Order here is the order at the top of the Chinese picker.
const common = new Map([
  ["Asia/Shanghai", "中国（上海/北京）"],
  ["Asia/Hong_Kong", "中国香港"],
  ["Asia/Macau", "中国澳门"],
  ["Asia/Taipei", "中国台北"],
  ["Asia/Singapore", "新加坡"],
  ["Asia/Tokyo", "日本（东京）"],
  ["Asia/Seoul", "韩国（首尔）"],
  ["Asia/Bangkok", "泰国（曼谷）"],
  ["Australia/Sydney", "澳大利亚（悉尼）"],
  ["Europe/London", "英国（伦敦）"],
  ["Europe/Paris", "法国（巴黎）"],
  ["America/New_York", "美国（纽约）"],
  ["America/Los_Angeles", "美国（洛杉矶）"],
  ["UTC", "协调世界时"],
]);

const regions: Record<string, string> = {
  Africa: "非洲",
  America: "美洲",
  Antarctica: "南极洲",
  Arctic: "北极",
  Asia: "亚洲",
  Atlantic: "大西洋",
  Australia: "大洋洲",
  Europe: "欧洲",
  Indian: "印度洋",
  Pacific: "太平洋",
};

function zoneName(
  timeZone: string,
  timeZoneName: "longOffset" | "shortGeneric" | "longGeneric",
  at: Date,
) {
  return new Intl.DateTimeFormat("zh-CN", { timeZone, timeZoneName })
    .formatToParts(at)
    .find((part) => part.type === "timeZoneName")?.value;
}

function chinesePlace(zone: string, at: Date) {
  const known = common.get(zone);
  if (known) return known;
  if (zone.startsWith("Etc/")) return "固定偏移";
  const region = regions[zone.split("/")[0] ?? ""];
  const city = timezoneCities[zone];
  if (city) return `${region} · ${city}`;
  // Chinese shortGeneric distinguishes cities sharing a long name, e.g. Paris and Rome.
  for (const style of ["shortGeneric", "longGeneric"] as const) {
    const place = zoneName(zone, style, at);
    if (place && /\p{Script=Han}/u.test(place) && !/[a-z]/i.test(place)) {
      return [region, place.replace(/时间$/, "")].filter(Boolean).join(" · ");
    }
  }
  return region ?? "当地时间";
}

function describeZone(zone: string, locale: string, at: Date) {
  const chinese = locale.startsWith("zh");
  try {
    const gmt = zoneName(zone, "longOffset", at);
    const offset = gmt === "GMT" ? "+00:00" : gmt?.replace(/^GMT/, "");
    const place = chinese ? chinesePlace(zone, at) : timeZonePlace(zone);
    return {
      label: offset ? `UTC${offset} · ${place}` : place,
      order: offset ? Number(offset.replace(":", "")) : Infinity,
    };
  } catch (error) {
    // A saved zone may be newer than this browser's timezone database.
    if (!(error instanceof RangeError)) throw error;
    return { label: chinese ? "当前时区（设备不支持）" : timeZonePlace(zone), order: Infinity };
  }
}

export function timezoneLabel(zone: string, locale: string, at = new Date()) {
  return describeZone(canonicalTimeZone(zone), locale, at).label;
}

/** Keep the saved IANA spelling for selection and submission, even when it is an alias. */
export function timezoneOptions(current: string, locale: string, at = new Date()) {
  const zones = new Set(
    typeof Intl.supportedValuesOf === "function"
      ? Intl.supportedValuesOf("timeZone")
      : common.keys(),
  );
  zones.add("UTC");
  const canonical = canonicalTimeZone(current);
  if (!zones.has(current)) {
    zones.delete(canonical);
    zones.add(current);
  }
  const pinned = locale.startsWith("zh") ? [...common.keys()] : [];
  const options = [...zones].map((value) => {
    const zone = value === current ? canonical : value;
    const rank = pinned.indexOf(zone);
    return { value, ...describeZone(zone, locale, at), rank: rank < 0 ? pinned.length : rank };
  });
  const collator = new Intl.Collator(locale);
  return options.sort(
    (a, b) => a.rank - b.rank || a.order - b.order || collator.compare(a.label, b.label),
  );
}
