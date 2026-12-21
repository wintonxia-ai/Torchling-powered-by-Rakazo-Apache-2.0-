import { useLayoutEffect } from "react";
import { useNavigate } from "react-router-dom";
import { AdminOrgStructurePage, OrgStructurePage, setActiveSpaceId } from "../pages/torchling/org";
import { Forbidden } from "./Forbidden";
import { useWorkspace } from "./workspace-context";

export function OrganizationStructure({ design }: { design: boolean }) {
  const { data, activeSpaceId } = useWorkspace();
  const navigate = useNavigate();
  useLayoutEffect(() => {
    setActiveSpaceId(activeSpaceId);
    return () => setActiveSpaceId(null);
  }, [activeSpaceId]);
  if (!design) return <OrgStructurePage uid={data.uid} />;
  if (data.admin !== true) return <Forbidden />;
  return (
    <AdminOrgStructurePage
      uid={data.uid}
      onOpenProjectAdminGrant={() => navigate("/w/manage/collaboration?review=grants")}
    />
  );
}
