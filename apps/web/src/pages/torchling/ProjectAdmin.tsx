import { Button, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Notice } from "../../components/Notice";
import type { Person } from "./Home";

const api = "/api/v1/torchling/";
type Grant = { memberId: string; memberName: string; revision: number; id: string };
async function request<T>(url: string, body?: object): Promise<T> {
  const r = await fetch(api + url, {
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (r.status === 403) throw Error("无权管理该项目的负责人");
  if (r.status === 409) throw Error("授权已变化，请核对最新名单");
  if (!r.ok) throw Error("操作未完成，请刷新后重试");
  return r.json();
}
export function ProjectAdmin({ people, uid }: { people: Person[]; uid: string }) {
  const [projectId, choose] = useState("");
  const [memberId, select] = useState("");
  const projects = useQuery({
    queryKey: ["torchling", uid, "projects"],
    queryFn: () => request<{ projects: Person[] }>("projects"),
    retry: false,
    gcTime: 0,
  });
  const current = useQuery({
    queryKey: ["torchling", uid, "admins", projectId],
    queryFn: () =>
      request<{ admins: Grant[] }>(`project-admins?projectId=${encodeURIComponent(projectId)}`),
    enabled: !!projectId,
    retry: false,
    gcTime: 0,
  });
  const command = useRef<{ key: string; id: string } | null>(null);
  const change = useMutation({
    mutationFn: async (action: "grant" | "revoke") => {
      const expectedRevision = action === "revoke" ? active?.revision : undefined;
      const key = JSON.stringify([action, projectId, memberId, active?.id, expectedRevision]);
      if (command.current?.key !== key) command.current = { key, id: crypto.randomUUID() };
      await request(`project-admins/${action}`, {
        projectId,
        memberId,
        expectedRevision,
        requestId: command.current.id,
      });
      command.current = null;
      const updated = await current.refetch();
      if (
        !updated.isSuccess ||
        updated.data.admins.some((g) => g.memberId === memberId) !== (action === "grant")
      )
        throw Error("授权结果尚未确认，请重新核对名单");
      return action;
    },
    onError: async () => {
      await current.refetch();
    },
  });
  const choices = (v: Person[]) => v.map((p) => ({ label: p.name, value: p.id }));
  const active = current.data?.admins.find((g) => g.memberId === memberId);
  const selected = people.find((p) => p.id === memberId);
  const project = projects.data?.projects.find((p) => p.id === projectId);
  return (
    <section className="torch-card-elevated mx-auto w-full max-w-4xl space-y-5 overflow-y-auto rounded-2xl p-5">
      <div className="flex items-center justify-between">
        <SectionHeading as="h2" variant="heading">
          项目负责人授予与撤销
        </SectionHeading>
        <Link to="/governance/workspaces" className="text-body-sm underline">
          工作空间管理
        </Link>
      </div>
      <p className="rounded-lg bg-tone-gold/10 px-3 py-2 text-body-sm">
        授权仅在所选项目内生效。请核对项目与成员后再操作。
      </p>
      {projects.isError ? (
        <Notice tone="error">
          项目列表不可用{" "}
          <Button size="sm" variant="outline" onClick={() => void projects.refetch()}>
            重试
          </Button>
        </Notice>
      ) : (
        <OptionSelect
          aria-label="选择项目"
          placeholder="选择项目"
          value={projectId || null}
          options={choices(projects.data?.projects ?? [])}
          onValueChange={(id) => {
            choose(id);
            select("");
            change.reset();
          }}
          disabled={change.isPending}
        />
      )}
      {!projects.isError && project && (
        <>
          <OptionSelect
            aria-label="选择成员"
            placeholder="选择成员"
            value={memberId || null}
            options={choices(people)}
            onValueChange={(id) => {
              select(id);
              change.reset();
            }}
            disabled={change.isPending}
          />
          {current.isError ? (
            <Notice tone="error">
              无权查看或授权记录不可用{" "}
              <Button size="sm" variant="outline" onClick={() => void current.refetch()}>
                重试
              </Button>
            </Notice>
          ) : (
            current.data && (
              <>
                <p className="text-body-sm text-muted-foreground">
                  当前项目负责人　
                  {current.data.admins.map((a) => a.memberName).join("、") || "暂无"}
                </p>
                {selected && (
                  <Table aria-label="项目负责人授权范围">
                    <TableHeader>
                      <TableRow>
                        {["项目", "成员", "当前身份", "授权范围"].map((name) => (
                          <TableHead key={name} scope="col">
                            {name}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow>
                        <TableCell>{project.name}</TableCell>
                        <TableCell>{selected.name}</TableCell>
                        <TableCell>{active ? "项目负责人" : "未授予"}</TableCell>
                        <TableCell className="whitespace-normal">
                          仅限本项目，不含转授权、其他项目或企业管理权限。
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                )}
                {selected && (
                  <Button
                    disabled={change.isPending || current.isFetching}
                    onClick={() => change.mutate(active ? "revoke" : "grant")}
                  >
                    {active ? "撤销" : "授予"}项目负责人
                  </Button>
                )}
                {change.isSuccess &&
                  selected &&
                  !current.isFetching &&
                  Boolean(active) === (change.data === "grant") && (
                    <p role="status">
                      {project.name}，{selected.name}{" "}
                      {change.data === "grant" ? "已授予" : "已撤销"}
                    </p>
                  )}
                {change.isError && <Notice tone="error">{change.error.message}</Notice>}
              </>
            )
          )}
        </>
      )}
    </section>
  );
}
