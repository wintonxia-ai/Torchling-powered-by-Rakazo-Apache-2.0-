import { SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Embedded, ModuleTabs, SpaceSwitcher } from "../../shell-v3/Embedded";
import type { Directory as FileDirectory } from "../../shell-v3/file-spaces/client";
import {
  client,
  orgModuleLink,
  privateFileSpace,
  sharedPrivateOrgFilesLink,
} from "../../shell-v3/file-spaces/client";
import {
  authorizedList,
  navigationAccess,
  navigationKey,
  reportNavigationStatus,
} from "../../shell-v3/navigation-cache";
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

function httpStatus(error: unknown) {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: unknown }).status;
    return status === 401 || status === 403 ? status : undefined;
  }
}

function PrivateOrgModuleTabs({
  fileSpaceId,
  orgSpaceId,
  active,
}: {
  fileSpaceId?: string;
  orgSpaceId: string;
  active: string;
}) {
  const filesTo = fileSpaceId
    ? sharedPrivateOrgFilesLink(fileSpaceId, orgSpaceId)
    : `/w/space/private?orgSpaceId=${encodeURIComponent(orgSpaceId)}`;
  const tabs = [
    ["files", "微盘文件", filesTo],
    ["board", "看板", orgModuleLink("board", orgSpaceId)],
    ["knowledge", "知识库记忆", orgModuleLink("knowledge", orgSpaceId)],
    ["usage", "预算用量", orgModuleLink("usage", orgSpaceId)],
  ] as const;
  return (
    <nav aria-label="私人 AI 组织模块" className="flex flex-wrap gap-2 border-b px-4 py-2">
      {tabs.map(([id, label, to]) => (
        <Link
          key={id}
          to={to}
          aria-current={active === id ? "page" : undefined}
          className={`rounded-lg px-2 py-2 text-body-sm hover:bg-muted ${active === id ? "bg-secondary" : ""}`}
          data-file-space-id={id === "files" ? fileSpaceId : undefined}
          data-org-space-id={id === "files" ? undefined : orgSpaceId}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function SpaceModules({ tab }: { tab: string }) {
  const { data, activeSpaceId } = useWorkspace();
  const [params] = useSearchParams();
  const queried = params.get("spaceId");
  const queriedSpace = queried ? data.spaces.find((s) => s.id === queried) : undefined;
  const activeSpace = data.spaces.find((s) => s.id === activeSpaceId);
  const orgSpace =
    queriedSpace?.kind === "ai-organization"
      ? queriedSpace
      : activeSpace?.kind === "ai-organization"
        ? activeSpace
        : undefined;
  const space = orgSpace ?? activeSpace;
  const catalog = useQuery({
    ...authorizedList,
    queryKey: [
      "torchling",
      "file-spaces-catalog",
      data.uid,
      orgSpace?.id ?? "",
      navigationKey(data.uid, orgSpace?.id ?? ""),
    ],
    enabled: Boolean(orgSpace),
    queryFn: async ({ signal }) => {
      const epoch = navigationAccess().sessionEpoch;
      try {
        const result = await client(signal)<FileDirectory>("catalog");
        const access = navigationAccess();
        if (access.sessionEpoch !== epoch || access.blocked) throw Error("账号已变化，请刷新");
        if (result.uid !== data.uid || !result.org || (access.org && access.org !== result.org)) {
          reportNavigationStatus(403, epoch);
          throw Error("账号已变化，请刷新");
        }
        return result;
      } catch (error) {
        const status = httpStatus(error);
        if (status) reportNavigationStatus(status, epoch);
        throw error;
      }
    },
  });
  if (!space) return null;
  const orgSpaceId = orgSpace?.id;
  const fileSpaceId = catalog.data ? privateFileSpace(catalog.data.spaces)?.id : undefined;
  if (orgSpaceId) {
    const filesTab = tab === "files" || tab === "private";
    const filesUnavailable = filesTab && (catalog.isError || (catalog.isFetched && !fileSpaceId));
    return (
      <Embedded surface="embedded">
        <div className="border-b px-4 py-2 text-body-sm">
          <span>我的私人空间</span>
          <span className="px-1 text-muted-foreground">/</span>
          <span>私人 AI 组织专区</span>
          <span className="px-1 text-muted-foreground">/</span>
          <span className="font-medium">{orgSpace.name}</span>
          <span className="ms-2 text-label text-muted-foreground">🔗 共用私人盘</span>
        </div>
        <PrivateOrgModuleTabs fileSpaceId={fileSpaceId} orgSpaceId={orgSpaceId} active={tab} />
        {filesTab && catalog.isPending && !catalog.data && (
          <p role="status" className="px-4 py-2 text-body-sm text-muted-foreground">
            正在读取共用私人盘…
          </p>
        )}
        {filesUnavailable && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-body-sm">
            <p role="alert">无法读取共用私人盘，请重试。</p>
            <button type="button" className="underline" onClick={() => void catalog.refetch()}>
              重试
            </button>
          </div>
        )}
        {tab === "board" && <BoardPage key={JSON.stringify([data.uid, orgSpaceId])} embedded />}
        {tab === "artifacts" && <ArtifactsPage key={orgSpaceId} surface="embedded" />}
        {tab === "knowledge" && (
          <section
            key={JSON.stringify([data.uid, orgSpaceId])}
            className="mx-auto w-full max-w-4xl space-y-5 overflow-auto p-6"
          >
            <SectionHeading variant="heading">
              {orgSpace.name}
              <span className="ms-3 text-label text-muted-foreground">知识库记忆</span>
            </SectionHeading>
            <MemoryDocumentList input={{ scope: "user" }} testId="space-memory-list" />
          </section>
        )}
        {tab === "usage" && (
          <section className="overflow-auto p-6">
            <SpaceBudget
              key={JSON.stringify([data.uid, orgSpaceId])}
              spaceId={orgSpaceId}
              uid={data.uid}
              name={orgSpace.name}
            />
            <UsageSettingsPanel key={orgSpaceId} fixedSpaceId={orgSpaceId} />
          </section>
        )}
      </Embedded>
    );
  }
  const search = `?spaceId=${encodeURIComponent(space.id)}`;
  return (
    <Embedded surface="embedded">
      <ModuleTabs items={modules} active={tab} root="/w/space" label="空间模块" search={search}>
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
