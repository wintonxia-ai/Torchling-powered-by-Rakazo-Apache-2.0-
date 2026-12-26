import type { ChatPreferences } from "@rakazo/contracts";
import { composerModelPickerPreference } from "../models/composer-model-picker-preference";
import type { SpaceQueries } from "../query/query";
import { responseStreamingPreference } from "./response-streaming";

export const deviceChatPreferences = {
  composerModelPicker: composerModelPickerPreference,
  streamReplies: responseStreamingPreference,
};

export function chatPreferencesQuery(queries: SpaceQueries, userId?: string | null) {
  return {
    ...queries.me.queryOptions(),
    enabled: Boolean(userId),
    refetchOnWindowFocus: "always" as const,
  };
}

/**
 * Resolves effective chat preferences from account-saved values and device defaults.
 * When `saved.streamReplies` is `null` or `undefined`, streaming falls back to the
 * device preference (which defaults to enabled unless explicitly turned off).
 */
export function resolveChatPreferences(
  saved: ChatPreferences | undefined,
  device: { composerModelPicker: boolean; streamReplies: boolean },
) {
  return {
    composerModelPicker: saved?.composerModelPicker ?? device.composerModelPicker,
    streamReplies: saved?.streamReplies ?? device.streamReplies,
  };
}

export function useChatPreferences(saved: ChatPreferences | undefined) {
  const composerModelPicker = deviceChatPreferences.composerModelPicker.use();
  const streamReplies = deviceChatPreferences.streamReplies.use();
  return resolveChatPreferences(saved, { composerModelPicker, streamReplies });
}
