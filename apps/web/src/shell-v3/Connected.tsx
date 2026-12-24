import { ConnectedPage } from "../pages/torchling/connected/ConnectedPage";
import { navigationKey, usePageScroll } from "./navigation-cache";
import { useWorkspace } from "./workspace-context";

export function Connected({ section }: { section: "mail" | "calendar" }) {
  const { data, activeSpaceId, directory } = useWorkspace();
  const scroll = usePageScroll(data.uid, activeSpaceId, section);
  const reader = (
    <ConnectedPage
      key={JSON.stringify([section, navigationKey(data.uid, activeSpaceId)])}
      uid={data.uid}
      section={section}
      directory={directory}
    />
  );
  if (section === "mail") return null;
  return (
    <div ref={scroll} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
      {reader}
    </div>
  );
}
