/** Product UI only. Local-only endpoints and debug access keep their own gates. */
export function enterpriseUI() {
  return (
    import.meta.env.VITE_TORCHLING_V3 === "1" ||
    import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1"
  );
}
