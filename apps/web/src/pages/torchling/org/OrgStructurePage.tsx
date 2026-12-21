import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { Notice } from "../../../components/Notice";
import type { OrgAux } from "./OrgWorkspace";
import { OrgWorkspace } from "./OrgWorkspace";
import { useStructure } from "./useStructure";

/**
 * The ordinary organization page (A03-1, A03-2): display only. It renders no management
 * entry or structural control for anyone; the design surface lives on the admin page.
 */
export function OrgStructurePage({
  uid,
  onOpenAux,
  onOpenPersona,
  onOpenRole,
}: {
  uid: string;
  onOpenAux?: (target: OrgAux) => void;
  onOpenPersona?: (memberId: string) => void;
  onOpenRole?: (memberId: string) => void;
}) {
  const { t } = useLingui();
  const query = useStructure(uid, "readonly");
  if (query.isError) {
    return (
      <div className="p-4">
        <Notice tone="error">
          {t`无法读取组织结构。`}
          <Button variant="text" size="sm" className="ms-2" onClick={() => void query.refetch()}>
            {t`重新读取`}
          </Button>
        </Notice>
      </div>
    );
  }
  if (query.isFetching || !query.data) {
    return (
      <p role="status" className="p-4 text-body-sm text-muted-foreground">
        {t`正在读取组织结构…`}
      </p>
    );
  }
  return (
    <OrgWorkspace
      structure={query.data}
      onOpenAux={onOpenAux}
      onOpenPersona={onOpenPersona}
      onOpenRole={onOpenRole}
    />
  );
}
