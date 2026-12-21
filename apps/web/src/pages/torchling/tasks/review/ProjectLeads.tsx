import { Badge } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { withSpaceHeaders } from "../../../../lib/query/rpc";
import { Identity } from "../../ConversationPanel";

export function ProjectLeads({ uid, projectId }: { uid: string; projectId: string }) {
  const grants = useQuery({
    queryKey: ["torchling", "directory", uid, "task-leads", projectId],
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const r = await fetch(
        `/api/v1/torchling/project-admins?projectId=${encodeURIComponent(projectId)}`,
        { cache: "no-store", signal, headers: withSpaceHeaders(undefined, projectId) },
      );
      if (!r.ok) throw Error(r.status === 403 ? "仅企业管理员或项目负责人可查看" : "暂时无法读取");
      const data: { projectId: string; admins: { memberId: string; memberName: string | null }[] } =
        await r.json();
      if (data.projectId !== projectId) throw Error("项目已变化");
      return data.admins;
    },
  });
  return (
    <div className="space-y-2 rounded-xl bg-tone-gold/5 p-3">
      <dt className="text-label text-tone-gold">项目负责人</dt>
      <dd className="space-y-2 text-body-sm">
        {grants.isError
          ? grants.error.message
          : grants.isFetching || !grants.isFetchedAfterMount
            ? "正在核实…"
            : grants.data?.length
              ? grants.data.map((lead) => (
                  <div className="flex items-center gap-2" key={lead.memberId}>
                    <Identity name={lead.memberName ?? ""} />
                    {lead.memberName || "姓名不可见"}
                    {uid === lead.memberId && <Badge variant="gold">我</Badge>}
                  </div>
                ))
              : "暂无有效授权"}
      </dd>
    </div>
  );
}
