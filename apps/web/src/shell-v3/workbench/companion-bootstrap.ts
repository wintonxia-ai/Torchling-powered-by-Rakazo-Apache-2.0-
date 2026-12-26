import { registerCompanionRenderer } from "./companion-registry";

registerCompanionRenderer("visual-studio", async () => {
  const { ConnectedVisualPane } = await import(
    "../../components/visual-studio/VisualCompanionPane"
  );
  return { default: ConnectedVisualPane };
});
