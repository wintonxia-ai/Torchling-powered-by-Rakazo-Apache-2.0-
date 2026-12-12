export const TORCHLING_NAME = "炬灵 Torchling";

// Keep the user's UI language for actions and onboarding while branding this installation.
export function torchlingProductText(localized: string): string {
  return localized.replaceAll("Rakazo", TORCHLING_NAME);
}
