import type { CalendarOperation, CalendarResponse } from "@rakazo/contracts";
import type { AdapterContext, ConnectedConnector } from "./types.js";

export type ConnectedCalendarOperation = Extract<
  CalendarOperation,
  {
    action: "list_calendars" | "list_calendar_events" | "create_calendar_event";
  }
>;

/** The caller has resolved an exact connected account in the run's Space. */
export interface ConnectedCalendarProvider {
  /** Both methods are required to attest a private write. The latter must apply the ACL revision atomically. */
  verifyCalendarTarget?(
    connection: ConnectedConnector,
    operation: Extract<ConnectedCalendarOperation, { action: "create_calendar_event" }>,
    context: AdapterContext,
  ): Promise<
    | {
        accountId: string;
        calendarId: string;
        revision: string;
        recurring: boolean;
        ownerId: string;
        personal: boolean;
        shared: boolean;
        attendees: number;
        ics: boolean;
        outbound: boolean;
        tainted: boolean;
      }
    | undefined
  >;
  calendarIfPrivate?(
    connection: ConnectedConnector,
    operation: ConnectedCalendarOperation,
    idempotencyKey: string,
    context: AdapterContext,
    revision: string,
  ): Promise<CalendarResponse>;
  supportsCalendar(connection: ConnectedConnector): boolean;
  calendar(
    connection: ConnectedConnector,
    operation: ConnectedCalendarOperation,
    idempotencyKey: string,
    context: AdapterContext,
  ): Promise<CalendarResponse>;
}
