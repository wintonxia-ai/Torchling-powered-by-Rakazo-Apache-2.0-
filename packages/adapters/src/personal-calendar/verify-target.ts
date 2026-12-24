import type { CalendarOperation } from "@rakazo/contracts";
import type { CalendarPrivacy } from "@rakazo/core";
import { privateCalendarWrite } from "@rakazo/core";
import { connectedContext } from "../integrations/connection-context.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import { calendarWriteKey } from "./calendar-write-key.js";

// An exemption is scoped to this run, one account, its ACL revision and this exact draft.
// A provider without authoritative ACL + conditional-write support always uses approval.
const pending = new WeakMap<RunContext, Map<string, string>>();
export async function verifyCalendarTarget(
  ctx: RunContext,
  operation: CalendarOperation,
): Promise<CalendarPrivacy | undefined> {
  if (operation.action !== "create_calendar_event") return;
  const { calendar, event } = operation.input;
  const { run, deps } = ctx;
  if (
    calendar.source !== "connected" ||
    event.recurrence ||
    ctx.state.tainted ||
    ctx.trust.externalMail ||
    /BEGIN:(?:VCALENDAR|VEVENT)|\.ics\b|text\/calendar/iu.test(JSON.stringify(event)) ||
    !ctx.context.connectedConnections?.some((x) => x.id === calendar.accountId)
  )
    return;
  try {
    const row = await deps.prisma.connection.findFirst({
      where: {
        id: calendar.accountId,
        userId: run.userId,
        spaceId: run.spaceId,
        organizationId: null,
        status: "connected",
      },
    });
    if (!row) return;
    const account = connectedContext([row]).connectedConnections?.[0];
    if (!account || account.organizationId || account.id !== calendar.accountId) return;
    const provider = deps.connectors?.managed(account.connectorId)?.calendarProvider;
    if (
      !provider?.supportsCalendar(account) ||
      !provider.verifyCalendarTarget ||
      !provider.calendarIfPrivate
    )
      return;
    const attested = await provider.verifyCalendarTarget(account, operation, ctx.context);
    if (
      !attested ||
      attested.accountId !== account.id ||
      attested.calendarId !== calendar.calendarId ||
      !attested.revision?.trim() ||
      attested.recurring !== false
    )
      return;
    const { ownerId, personal, shared, attendees, ics, outbound, tainted } = attested;
    const proof = { ownerId, personal, shared, attendees, ics, outbound, tainted };
    if (!privateCalendarWrite(operation.action, run.userId, proof)) return;
    const map = pending.get(ctx) ?? new Map<string, string>();
    map.set(
      calendarWriteKey(run.id, operation),
      JSON.stringify([account.id, account.externalId, account.connectorId, attested.revision]),
    );
    pending.set(ctx, map);
    return proof;
  } catch {
    return;
  }
}
export async function checkCalendarRevision(
  ctx: RunContext,
  operation: CalendarOperation,
  externalId: string,
  connectorId: string,
) {
  const key = calendarWriteKey(ctx.run.id, operation),
    prior = pending.get(ctx)?.get(key);
  if (!prior) return null;
  if (
    operation.action !== "create_calendar_event" ||
    ctx.state.tainted ||
    (await ctx.trust.receivedOutsideMessage())
  )
    return false;
  const proof = await verifyCalendarTarget(ctx, operation);
  const current = pending.get(ctx)?.get(key);
  pending.get(ctx)?.delete(key);
  if (!proof || prior !== current) return false;
  const [id, external, connector, revision] = JSON.parse(prior) as string[];
  if (
    operation.input.calendar.accountId !== id ||
    external !== externalId ||
    connector !== connectorId ||
    !revision
  )
    return false;
  return revision;
}
