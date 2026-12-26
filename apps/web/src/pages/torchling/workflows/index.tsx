import { Suspense } from "react";
import { PageLoading } from "../../../components/PageLoading";
import { authClient } from "../../../lib/auth/auth";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { useQueryUserId } from "../../../lib/query/query";
import { useWorkspace } from "../../../shell-v3/workspace-context";

export { AiOrgInternalWorkflowPanel } from "./AiOrgInternalWorkflowPanel";

const CrossOrgWorkflowStudio = lazyComponent(() =>
  import("./cross-org/CrossOrgWorkflowStudio").then((m) => m.CrossOrgWorkflowStudio),
);

export function CrossOrganizationWorkflows() {
  const { data, activeSpaceId } = useWorkspace();
  const uid = useQueryUserId();
  const { data: session } = authClient.useSession();
  if (!uid || uid !== data.uid || uid !== session?.user.id) return null;
  return (
    <Suspense fallback={<PageLoading />}>
      <CrossOrgWorkflowStudio
        orgId={session.session?.activeOrganizationId ?? null}
        userId={uid}
        spaceId={activeSpaceId}
      />
    </Suspense>
  );
}
