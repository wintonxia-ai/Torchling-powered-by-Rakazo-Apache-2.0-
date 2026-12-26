import {
  normalizeResponseStreamingPreference,
  RESPONSE_STREAMING_STORAGE_KEY,
  responseStreamingEnabled,
} from "@rakazo/core";
import { createStoredPreference } from "./stored-preference";

/** Saved choice wins. Nothing saved leaves streaming on. */
export const responseStreamingPreference = createStoredPreference({
  key: RESPONSE_STREAMING_STORAGE_KEY,
  parse: (raw) => responseStreamingEnabled(normalizeResponseStreamingPreference(raw)),
  serialize: (enabled) => (enabled ? "on" : "off"),
});
