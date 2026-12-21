import { createContext, useContext } from "react";
import type { Origin } from "./RecallAction";
import { RecallAction } from "./RecallAction";
// Supplied only from a currently authorized projection. Native messages and work
// cards share this mapping even when a message was attached to an existing run.
export const LiveOrigins = createContext<
  ((kind: "message" | "work", id: string) => Origin | undefined) | undefined
>(undefined);
export function LinkedRecall({ message, thread }: { message: string; thread: string }) {
  const lookup = useContext(LiveOrigins);
  const origin = lookup?.("message", message);
  if (!origin || origin.messageId !== message || origin.conversationId !== thread) return null;
  return <RecallAction key={JSON.stringify(origin)} origin={origin} />;
}
