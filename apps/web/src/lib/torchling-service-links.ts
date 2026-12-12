export const torchlingServiceLinks = {
  signIn: "https://torchling.yansheng99.com/sign-in",
  explore: "https://torchling.yansheng99.com/explore/",
  yseesGrants: import.meta.env.VITE_TORCHLING_YSEES_URL?.startsWith("https://")
    ? import.meta.env.VITE_TORCHLING_YSEES_URL
    : undefined,
  openHandsCanvas: "https://openhands.yansheng99.com/canvas/",
} as const;
