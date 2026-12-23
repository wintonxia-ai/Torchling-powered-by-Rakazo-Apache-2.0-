import { SectionHeading } from "@rakazo/ui-web";
import { Link } from "react-router-dom";
import { Embedded, ModuleTabs, SpaceSwitcher } from "../../shell-v3/Embedded";
import { useWorkspace } from "../../shell-v3/workspace-context";
import { UsageSettingsPanel } from "../settings/UsageSettingsPanel";
import { ArtifactsPage } from "../space/Artifacts";
import { BoardPage } from "../space/Board";
import { MemoryDocumentList } from "../space/KnowledgeSection";
import { SpaceBudget } from "./SpaceBudget";

export const modules = [
  ["board", "看板"],
  ["artifacts", "产物"],
  ["knowledge", "知识库记忆"],
  ["usage", "预算用量"],
] as const;
export function SpaceModules({ tab }: { tab: string }) {
  const { data, activeSpaceId } = useWorkspace();
  const space = data.spaces.find((s) => s.id === activeSpaceId);
  if (!space) return null;
  const search = `?spaceId=${encodeURIComponent(space.id)}`;
  return (
    <Embedded surface="embedded">
      <ModuleTabs items={modules} active={tab} root="/w/space" label="空间模块" search={search}>
        <Link
          className="px-2 text-body-sm text-muted-foreground hover:underline"
          to={`/w/tasks/list${search}`}
        >
          任务
        </Link>
        <SpaceSwitcher to={(id) => `/w/space/${tab}?spaceId=${encodeURIComponent(id)}`} />
      </ModuleTabs>
      {tab === "board" && <BoardPage key={JSON.stringify([data.uid, space.id])} embedded />}
      {tab === "artifacts" && <ArtifactsPage key={space.id} surface="embedded" />}
      {tab === "knowledge" && (
        <section key={space.id} className="mx-auto w-full max-w-4xl space-y-5 overflow-auto p-6">
          <SectionHeading variant="heading">
            {space.name}
            <span className="ms-3 text-label text-muted-foreground">知识库记忆</span>
          </SectionHeading>
          <MemoryDocumentList input={{ scope: "user" }} testId="space-memory-list" />
        </section>
      )}
      {tab === "usage" && (
        <section className="overflow-auto p-6">
          {space.kind === "ai-organization" && (
            <SpaceBudget key={space.id} spaceId={space.id} uid={data.uid} name={space.name} />
          )}
          <UsageSettingsPanel key={space.id} fixedSpaceId={space.id} />
        </section>
      )}
    </Embedded>
  );
}
