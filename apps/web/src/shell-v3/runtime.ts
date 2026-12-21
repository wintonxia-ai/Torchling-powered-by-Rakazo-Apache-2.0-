export const phaseZero = Object.freeze({
  customerPortal: false,
  botWorkDelivery: false,
  orcaLocalHost: false,
  remoteGatewayHost: false,
});

export function isCustomerPath(path: string) {
  return /^\/portal\/customer(?:\/|$)/i.test(path);
}
