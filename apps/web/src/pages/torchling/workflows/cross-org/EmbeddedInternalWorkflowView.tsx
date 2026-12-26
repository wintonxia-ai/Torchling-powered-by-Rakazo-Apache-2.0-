import { Button, Empty, OptionSelect } from "@rakazo/ui-web";
import { Suspense } from "react";
import {
  Link,
  MemoryRouter,
  Navigate,
  useInRouterContext,
  useSearchParams,
} from "react-router-dom";
import { Notice } from "../../../../components/Notice";
import { PageLoading } from "../../../../components/PageLoading";
import { lazyComponent } from "../../../../lib/platform/preload-recovery";
import { useWorkspace } from "../../../../shell-v3/workspace-context";
import { useRoster } from "../../org/studio";
import { label } from "./schemas";

const InternalWorkflowPage = lazyComponent(() =>
  import("../internal-gov/InternalWorkflowPage").then((m) => m.InternalWorkflowPage),
);
type Props = { preferredSpace?: string };
export function EmbeddedInternalWorkflowView(props: Props) {
  return useInRouterContext() ? (
    <Panel {...props} />
  ) : (
    <MemoryRouter initialEntries={["/w/tasks/workflows?view=internal"]}>
      <Panel {...props} />
    </MemoryRouter>
  );
}
function Panel({ preferredSpace }: Props) {
  const { data } = useWorkspace();
  const roster = useRoster();
  const [params, setParams] = useSearchParams();
  if (roster.isError)
    return (
      <Notice tone="error">
        暂时无法读取 AI 组织。
        <Button variant="ghost" onClick={() => void roster.refetch()}>
          重试
        </Button>
      </Notice>
    );
  if (!roster.data) return <PageLoading />;
  const teams = roster.data.teams.filter((t) =>
    data.spaces.some((s) => s.kind === "ai-organization" && s.id === t.space),
  );
  const team =
    teams.find((t) => t.id === params.get("teamId")) ??
    teams.find((t) => t.space === preferredSpace) ??
    teams[0];
  if (!team)
    return (
      <Empty role="status">
        暂无可见的 AI 组织
        <Link className="underline" to="/w/org/ai-orgs">
          查看 AI 组织
        </Link>
      </Empty>
    );
  // Only the validated roster pair may reach the detail query. Never serialize a space key.
  const search = new URLSearchParams({ view: "internal", teamId: team.id }).toString();
  if (search !== params.toString()) return <Navigate replace to={{ search }} />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-5 pt-4 sm:px-8">
        <span className="shrink-0 text-body-sm text-muted-foreground">AI 组织</span>
        <OptionSelect
          aria-label="选择 AI 组织"
          value={team.id}
          className="min-w-0 max-w-xs"
          options={teams.map((t) => ({ value: t.id, label: label(t.name) }))}
          onValueChange={(teamId) => setParams({ view: "internal", teamId }, { replace: true })}
        />
      </div>
      <Suspense fallback={<PageLoading />}>
        <InternalWorkflowPage
          key={JSON.stringify([team.id, team.space])}
          teamId={team.id}
          spaceId={team.space}
          embedded
        />
      </Suspense>
    </div>
  );
}
