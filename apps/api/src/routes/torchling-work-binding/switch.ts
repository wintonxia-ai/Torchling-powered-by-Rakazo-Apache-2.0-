/**
 * Server-side master switch for controlled native Bot work delivery. It stays
 * off unless the deployment sets the variable explicitly to `1`, so a local
 * demo, a copied environment file or a missing variable can never start a
 * delegated delivery write. The switch is read per request, which also lets an
 * operator revoke it without restarting the API.
 */
export function botWorkDeliveryEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return env.TORCHLING_BOT_WORK_DELIVERY === "1";
}
