import { check } from "../../routes/torchling-work/model.js";
import { assertZone, localToUtc } from "./schedule-projection.js";
export function instant(input: string, zone: string) {
  assertZone(zone);
  return input.length === 16 ? localToUtc(input, zone) : new Date(input).toISOString();
}
export function wall(iso: string, zone: string) {
  return assertZone(zone).format(new Date(iso)).replace(" ", "T");
}
export function timing(x: { startAt: string; endAt: string; timeZone: string; allDay: boolean }) {
  const start = instant(x.startAt, x.timeZone),
    end = instant(x.endAt, x.timeZone);
  check(
    start < end &&
      (!x.allDay ||
        [start, end].every(
          (t) => wall(t, x.timeZone).endsWith("T00:00") && t.endsWith(":00.000Z"),
        )),
    400,
  );
  return { start, end };
}
export function instances(
  x: Parameters<typeof timing>[0] & {
    repeat?: { frequency: "daily" | "weekly" | "monthly"; count: number };
  },
) {
  const first = timing(x),
    out = [first],
    rule = x.repeat;
  if (!rule) return out;
  const base = new Date(wall(first.start, x.timeZone) + "Z");
  const duration = Date.parse(wall(first.end, x.timeZone) + "Z") - base.getTime();
  check(duration > 0 && rule.count <= 64, 400);
  for (let i = 1; out.length < rule.count; i++) {
    const d = new Date(base);
    if (rule.frequency === "monthly") {
      d.setUTCMonth(d.getUTCMonth() + i);
      if (d.getUTCDate() !== base.getUTCDate()) continue;
    } else d.setUTCDate(d.getUTCDate() + i * (rule.frequency === "weekly" ? 7 : 1));
    const local = (ms: number) => new Date(ms).toISOString().slice(0, 16);
    out.push(timing({ ...x, startAt: local(d.getTime()), endAt: local(d.getTime() + duration) }));
  }
  return out;
}
