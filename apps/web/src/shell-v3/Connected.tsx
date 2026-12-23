import { ConnectedPage } from "../pages/torchling/connected/ConnectedPage";
import { MailSlot } from "../pages/torchling/torchlink/slots";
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
  const home = data.spaces.find((space) => space.kind === "private")?.id;
  const spaceId = activeSpaceId ?? home;
  return (
    <div ref={scroll} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
      {section === "mail" ? (
        <MailSlot uid={data.uid} spaceId={spaceId}>
          {spaceId === home ? reader : null}
        </MailSlot>
      ) : (
        reader
      )}
    </div>
  );
}
