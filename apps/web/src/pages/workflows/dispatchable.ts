export function dispatchable<T extends { id: string }>(bots: readonly T[]) {
  return bots.filter(
    (bot) =>
      !("publicBotId" in bot) &&
      !(
        "kind" in bot && ["public", "public-bot", "public_service_link"].includes(String(bot.kind))
      ) &&
      !("membershipKind" in bot && bot.membershipKind === "public_service_link"),
  );
}
export async function refusalText(response: Response, fallback: string) {
  if (response.status !== 403) return fallback;
  const data = await response.json().catch(() => null);
  return typeof data?.error === "string" && data.error.includes("公共 Bot") ? data.error : fallback;
}
