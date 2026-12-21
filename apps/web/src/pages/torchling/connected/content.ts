import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { z } from "zod";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import type { MailFolder } from "./model";

/**
 * Read-only content for one connected account. The server declares whether a safe read channel
 * exists in its accounts answer; when it does not, the views never call these and show the
 * channel as unavailable. When it does, each request names the account and the server must
 * verify the signed-in actor can read that connection before answering.
 */
const base = "/api/v1/torchling/connected";

const id = z.string().min(1);
const mail = z.object({
  id,
  from: z.string(),
  subject: z.string(),
  receivedAt: z.string(),
});
const summary = mail.extend({ preview: z.string(), unread: z.boolean() });
const detail = mail.extend({
  to: z.string(),
  body: z.string(),
  attachments: z.array(z.object({ name: z.string() })).optional(),
});
const calendar = z.object({ id, name: z.string() });
const event = z.object({
  id,
  calendarId: id.optional(),
  calendarName: z.string().optional(),
  title: z.string(),
  description: z.string().optional(),
  startsAt: z.string(),
  endsAt: z.string(),
  allDay: z.boolean().optional(),
});

export type MailSummary = z.infer<typeof summary>;
export type MailDetail = z.infer<typeof detail>;
export type CalendarSource = z.infer<typeof calendar>;
export type CalendarEvent = z.infer<typeof event>;

type ContentScope = {
  spaceId: string;
  accountId: string;
  signal: AbortSignal;
  onUnauthorized: () => void;
  preview?: boolean;
};

export type ContentResult<T> =
  | { kind: "ready"; value: T }
  | { kind: "unavailable"; status: 404 | 501 }
  | { kind: "denied" };

async function read<T>(
  path: string,
  scope: ContentScope,
  schema: z.ZodType<T>,
): Promise<ContentResult<T>> {
  if (!scope.spaceId) return { kind: "denied" };
  const signal = deadlineSignal(20_000, scope.signal);
  const response = await fetch(base + path, {
    credentials: "include",
    headers: { "x-rakazo-space-id": scope.spaceId },
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    signal,
  });
  // The read-only content route is optional in this baseline: no route means nothing readable.
  if (response.status === 404 || response.status === 501)
    return { kind: "unavailable", status: response.status };
  if (response.status === 401) {
    recheckSessionOnUnauthorized(401);
    if (!scope.signal.aborted) scope.onUnauthorized();
    return { kind: "denied" };
  }
  if (response.status === 403) return { kind: "denied" };
  if (!response.ok) throw new Error("content-unavailable");
  const data = await readBoundedJsonResponse<unknown>(response, 4 * 1024 * 1024, signal);
  const flags = z
    .object({
      // The detail payload spreads the mail summary over the preview flag.
      // Accept that string only for a previously authorized local message.
      preview: (path.startsWith("/mail/") && scope.preview
        ? z.union([z.boolean(), z.string()])
        : z.boolean()
      ).optional(),
      readOnly: z.boolean().optional(),
      canSend: z.boolean().optional(),
      external: z.boolean().optional(),
      accountId: id.optional(),
    })
    .parse(data);
  if (
    (flags.accountId !== undefined && flags.accountId !== scope.accountId) ||
    Boolean(scope.preview) !== (flags.preview === true || typeof flags.preview === "string") ||
    (scope.preview &&
      !(
        flags.readOnly === true &&
        flags.external === false &&
        flags.canSend === false &&
        flags.accountId === scope.accountId
      ))
  )
    return { kind: "denied" };
  return { kind: "ready", value: schema.parse(data) };
}

function query(params: Record<string, string>): string {
  return `?${new URLSearchParams(params).toString()}`;
}

export function fetchMailbox(
  input: ContentScope & {
    folder: MailFolder;
  },
): Promise<ContentResult<{ items: MailSummary[] }>> {
  return read(
    `/mail${query({ accountId: input.accountId, folder: input.folder, limit: "50" })}`,
    input,
    z.object({ items: z.array(summary) }),
  );
}

export function fetchMailDetail(
  input: ContentScope & {
    messageId: string;
  },
): Promise<ContentResult<MailDetail>> {
  return read(
    `/mail/${encodeURIComponent(input.messageId)}${query({ accountId: input.accountId })}`,
    input,
    detail,
  );
}

export function fetchCalendarEvents(
  input: ContentScope & {
    from: string;
    to: string;
  },
): Promise<ContentResult<{ items: CalendarEvent[]; calendars?: CalendarSource[] }>> {
  return read(
    `/calendar${query({ accountId: input.accountId, from: input.from, to: input.to })}`,
    input,
    z.object({ items: z.array(event), calendars: z.array(calendar).optional() }),
  );
}

export function fetchCalendarDetail(
  input: ContentScope & { eventId: string },
): Promise<ContentResult<CalendarEvent>> {
  return read(
    `/calendar/${encodeURIComponent(input.eventId)}${query({ accountId: input.accountId })}`,
    input,
    event,
  );
}
