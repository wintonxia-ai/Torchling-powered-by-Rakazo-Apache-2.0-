import { createContext, useContext } from "react";

// Presentation only. All RPCs retain their independent server-side checks.
export const ReadOnlyCatalog = createContext(false);
export function useReadOnlyCatalog() {
  return useContext(ReadOnlyCatalog);
}
