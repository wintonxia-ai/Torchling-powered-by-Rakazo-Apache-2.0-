export const roleWorkbenchPath = "/prototype/role-workbench";
export function localWorkbenchEnabled() {
  return (
    import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" &&
    ["localhost", "127.0.0.1", "127.0.0.2", "[::1]"].includes(window.location.hostname)
  );
}
