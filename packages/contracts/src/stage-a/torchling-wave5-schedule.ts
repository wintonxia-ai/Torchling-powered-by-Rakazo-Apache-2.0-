import { z } from "zod";
export const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !s.includes("\0"));
export const timeZone = text(80).pipe(z.string().min(1));
export const timeInput = z.union([
  z.iso.datetime({ offset: true }),
  z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
]);
const scope = { spaceId: text(160).optional() };
export const createEvent = z.strictObject({
  ...scope,
  requestId: z.uuid(),
  title: text(200).pipe(z.string().min(1)),
  startAt: timeInput,
  endAt: timeInput,
  timeZone,
  allDay: z.boolean().default(false),
  notes: text(4000).default(""),
});
export const eventWindow = z
  .strictObject({
    ...scope,
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
  })
  .refine((x) => Date.parse(x.from) < Date.parse(x.to));
export const deleteEvent = z.strictObject({ ...scope, id: z.uuid() });
export type NativeEvent = {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  timeZone: string;
  allDay: boolean;
  notes: string;
};
