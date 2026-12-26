import { useEffect, useLayoutEffect, useState } from "react";
import { TorchlingModal } from "../components/TorchlingModal";
import { AdminOrgStructurePage, OrgStructurePage, setActiveSpaceId } from "../pages/torchling/org";
import { ProjectAdmin } from "../pages/torchling/ProjectAdmin";
import { Forbidden } from "./Forbidden";
import { useKeepAliveActive } from "./KeepAliveHost";
import { useWorkspace } from "./workspace-context";

export function OrganizationStructure({ design }: { design: boolean }) {
  const { data, activeSpaceId } = useWorkspace();
  const slotActive = useKeepAliveActive();
  const [grantsOpen, setGrantsOpen] = useState(false);
  useLayoutEffect(() => {
    setActiveSpaceId(activeSpaceId);
    return () => setActiveSpaceId(null);
  }, [activeSpaceId]);
  useEffect(() => {
    if (!slotActive) setGrantsOpen(false);
  }, [slotActive]);
  if (!design) return <OrgStructurePage uid={data.uid} />;
  if (data.admin !== true) return <Forbidden />;
  return (
    <>
      <AdminOrgStructurePage uid={data.uid} onOpenProjectAdminGrant={() => setGrantsOpen(true)} />
      {grantsOpen && slotActive ? (
        <TorchlingModal
          size="lg"
          title="项目负责人授权"
          testId="org-project-admin-modal"
          onClose={() => setGrantsOpen(false)}
        >
          <ProjectAdmin uid={data.uid} people={data.people} />
        </TorchlingModal>
      ) : null}
    </>
  );
}
