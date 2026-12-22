export const phaseZero = Object.freeze({
  customerPortal: false,
  botWorkDelivery: false,
  orcaLocalHost: false,
  remoteGatewayHost: false,
});

export function isWorkbenchPath(path: string) {
  return /^\/w\/workbench(?:\/|$)/.test(path);
}

export function isCustomerPath(path: string) {
  return /^\/portal\/customer(?:\/|$)/i.test(path);
}
