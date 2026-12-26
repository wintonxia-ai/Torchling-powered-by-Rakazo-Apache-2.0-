import { Button, Sheet, SheetContent, SheetTitle } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { EvolutionProposalInbox } from "../../stage-a/evolution/EvolutionProposalInbox";
import { usePersonalEvolutionAccess } from "../enterprise-access";
import { useKeepAliveActive } from "../KeepAliveHost";

export function PersonalGovernanceEntry({
  userId,
  spaceId,
  leader,
  threadId,
}: {
  userId: string;
  spaceId: string;
  leader: string;
  threadId: string;
}) {
  const allowed = usePersonalEvolutionAccess(userId, spaceId);
  const [open, setOpen] = useState(false);
  const slotActive = useKeepAliveActive();
  useEffect(() => {
    if (!slotActive) setOpen(false);
  }, [slotActive]);
  useEffect(() => {
    setOpen(false);
  }, [userId, spaceId, leader]);
  if (!allowed || !userId || !spaceId || !leader || !threadId) return null;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="w-full justify-start"
        data-testid="personal-governance-entry"
        onClick={() => setOpen(true)}
      >
        批准与变更记录
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-4 overflow-y-auto p-4 sm:max-w-xl">
          <SheetTitle>批准与变更记录</SheetTitle>
          <p className="text-body-sm text-muted-foreground">
            助手提议建组织、改规则或申请高敏操作后的审批记录会留在这里，支持随时回滚
          </p>
          {open ? (
            <EvolutionProposalInbox
              scopeKind="personal_home"
              view="history"
              user={userId}
              space={spaceId}
              leader={leader}
              threadId={threadId}
              emptyHint="暂无批准或变更记录"
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
