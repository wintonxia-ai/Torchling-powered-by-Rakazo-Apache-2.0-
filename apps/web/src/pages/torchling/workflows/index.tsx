import { authClient } from "../../../lib/auth/auth";
import { useQueryUserId } from "../../../lib/query/query";
import { useWorkspace } from "../../../shell-v3/workspace-context";
import { CrossOrgWorkflowStudio } from "./cross-org/CrossOrgWorkflowStudio";

export { AiOrgInternalWorkflowPanel } from "./AiOrgInternalWorkflowPanel";

export function CrossOrganizationWorkflows() {
  const { data, activeSpaceId } = useWorkspace();
  const uid = useQueryUserId();
  const { data: session } = authClient.useSession();
  if (!uid || uid !== data.uid || uid !== session?.user.id) return null;
  return (
    <CrossOrgWorkflowStudio
      orgId={session.session?.activeOrganizationId ?? null}
      userId={uid}
      spaceId={activeSpaceId}
    />
  );
}
