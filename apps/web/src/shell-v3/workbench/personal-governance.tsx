import { Button, Sheet, SheetContent, SheetTitle } from "@rakazo/ui-web";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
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
  const to = `/w/org/ai-workflow?${new URLSearchParams({ scope: "personal_home", spaceId })}`;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="w-full justify-start"
        data-testid="personal-governance-entry"
        onClick={() => setOpen(true)}
      >
        治理提案与审计记录
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-4 overflow-y-auto p-4 sm:max-w-xl">
          <div className="flex items-start justify-between gap-3 pe-8">
            <SheetTitle>治理提案与审计记录</SheetTitle>
            <Link
              className="inline-flex shrink-0 items-center gap-1 text-body-sm text-muted-foreground hover:text-foreground"
              to={to}
              state={{ userId, leader, threadId }}
              onClick={() => setOpen(false)}
            >
              前往完整页
              <ExternalLink aria-hidden className="size-3.5" />
            </Link>
          </div>
          {open ? (
            <EvolutionProposalInbox
              scopeKind="personal_home"
              view="history"
              user={userId}
              space={spaceId}
              leader={leader}
              threadId={threadId}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
