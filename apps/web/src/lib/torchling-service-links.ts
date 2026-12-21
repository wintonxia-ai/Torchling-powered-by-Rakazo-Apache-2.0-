import { TORCHLING_PUBLIC_LINKS } from "@rakazo/contracts";

export const torchlingServiceLinks = {
  ...TORCHLING_PUBLIC_LINKS,
  yseesGrants: import.meta.env.VITE_TORCHLING_YSEES_URL?.startsWith("https://")
    ? import.meta.env.VITE_TORCHLING_YSEES_URL
    : undefined,
  openHandsCanvas: "https://openhands.yansheng99.com/canvas/",
} as const;
