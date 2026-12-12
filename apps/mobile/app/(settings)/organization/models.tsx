import { Redirect } from "expo-router";

// Keep old bookmarks on the single account-level settings page.
export default function LegacyOrganizationModels() {
  return <Redirect href="/models" />;
}
