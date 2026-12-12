export const mainBotKey = (userId: string) => ["torchling", "main-bot", userId] as const;

type MainBotCatalog = { uid: string; bots: { id: string; isMain: boolean }[] };

export function designatedBot(catalog: MainBotCatalog) {
  return catalog.bots.find((bot) => bot.isMain)?.id ?? null;
}

export async function fetchMainBot(userId: string, signal: AbortSignal) {
  const response = await fetch("/api/v1/torchling/workspaces", { cache: "no-store", signal });
  if (!response.ok) throw new Error("无法读取主 Bot");
  const catalog: MainBotCatalog = await response.json();
  return catalog.uid === userId ? designatedBot(catalog) : null;
}
