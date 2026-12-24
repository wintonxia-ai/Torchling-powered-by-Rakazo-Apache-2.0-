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
  attendees: z
    .array(text(160).pipe(z.string().min(1)))
    .max(50)
    .optional(),
  repeat: z
    .strictObject({
      frequency: z.enum(["daily", "weekly", "monthly"]),
      count: z.int().min(2).max(64),
    })
    .optional(),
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
  revision: number;
  own: boolean;
  seriesId: string | null;
  seriesRevision?: number;
  occurrenceKey: string | null;
  meetingId: string | null;
  response: string | null;
  reminded: boolean;
  source?: "external_mail";
  tainted?: true;
};

export const eventChange = z.strictObject({
  ...scope,
  requestId: z.uuid(),
  eventId: z.uuid(),
  baseRevision: z.int().positive(),
  seriesRevision: z.int().positive().optional(),
  occurrenceKey: z.iso.datetime({ offset: true }).nullish(),
  scope: z.enum(["single", "future", "series"]).default("single"),
});
export const rescheduleEvent = eventChange.extend({
  startAt: timeInput,
  endAt: timeInput,
  timeZone,
});
export const respondEvent = eventChange.extend({
  response: z.enum(["accepted", "declined", "tentative"]),
});
export const eventMeeting = eventChange.extend({ meetingId: z.uuid() });
export const eventInvite = eventChange.extend({
  recipients: z.array(z.email().max(254)).min(1).max(50),
  method: z.enum(["REQUEST", "CANCEL"]).default("REQUEST"),
});
const invitationHash = z.string().regex(/^[0-9a-f]{64}$/);
export const eventConfirm = eventInvite.extend({
  confirmed: z.literal(true),
  previewDigest: invitationHash,
  proof: invitationHash,
  expiresAt: z.int().positive(),
});
export const eventInviteStatus = z.strictObject({
  eventId: z.uuid(),
  scope: z.enum(["single", "series"]).default("single"),
});
export const eventReconcile = eventInviteStatus.extend({
  confirmed: z.literal(true),
  previewDigest: invitationHash,
});
export const busyRequest = z.strictObject({
  ...scope,
  userRefs: z.array(text(160)).min(1).max(50),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
});
