import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useQueryUserId, useSave } from "../../../lib/query/query";
import { useWorkspaceDirectory } from "../connected/data";
import type { Probe } from "./local-orca-api";
import { localJson, root, UnverifiedRuntime } from "./local-orca-api";

export type Target = { id: string; hostId: string; name: string; agent: string };
export type Bound = Target & { bindingId: string; runtimeId: string; revision: number };
export type Managed = {
  botId: string;
  name: string;
  spaceId: string;
  team: string | null;
  job: string;
  color: string;
  avatar: "rakazo" | "organic";
  category: "private" | "organization" | "supervision";
  revision: number;
  legacy: boolean;
  binding: Bound | null;
};
type Catalog = {
  uid: string;
  discovery: Probe | null;
  bots: Managed[];
  occupied: [string, string][];
};
type Request = {
  requestId: string;
  expectedRevision: number;
  target: Pick<Bound, "runtimeId" | "id" | "hostId"> | null;
  confirmationId?: string;
};
type Preview = {
  confirmationId: string;
  expiresAt: string;
  before: Target | null;
  after: Target | null;
  legacy: boolean;
};
const key = (uid: string) => ["torchling", "harness", uid] as const;
export const address = (t: Target) => `${t.hostId}/${t.id}`;
export function useHarness(expected?: string) {
  const user = useQueryUserId() ?? "";
  const uid = expected ?? user;
  const workspace = useWorkspaceDirectory(uid);
  const home =
    workspace.data?.uid === uid
      ? workspace.data.spaces.find((s) => s.kind === "private")?.id
      : undefined;
  const query = useQuery({
    queryKey: key(uid),
    queryFn: async () => {
      if (!home) throw Error("缺少私人工作台");
      const result = await localJson<Catalog>(home, `${root}/harness`);
      if (result.uid !== uid || !Array.isArray(result.bots) || !Array.isArray(result.occupied))
        throw Error("登录账号已变化");
      return result;
    },
    enabled: !!home && uid === user,
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const failed = user !== uid || workspace.isError || (!!workspace.data && !home) || query.isError;
  return {
    uid,
    home: home ?? "",
    data: !failed && home ? query.data : undefined,
    failed,
    unverified:
      !!home && uid === user && !workspace.isError && query.error instanceof UnverifiedRuntime,
    refresh: () => void (home ? query.refetch() : workspace.refetch()),
    busy: query.isFetching,
  };
}
export type Scope = ReturnType<typeof useHarness>;
export function useBinding(bot: Managed, scope: Scope) {
  const [step, setStep] = useState<{ request: Request; preview: Preview } | null>(null);
  const [open, setOpen] = useState(false);
  const save = useSave({
    save: (input: Request) =>
      localJson<Preview | { revision: number }>(
        scope.home,
        `${root}/${encodeURIComponent(bot.botId)}/harness`,
        input,
      ),
    failed: "无法保存绑定，请刷新后重试",
    stale: (input) =>
      input.confirmationId ? [key(scope.uid), ["torchling", "devices", scope.uid]] : [],
    onSaved(answer, request) {
      if ("confirmationId" in answer) setStep({ request, preview: answer });
      else {
        setStep(null);
        setOpen(false);
      }
    },
  });
  const choices = scope.data?.discovery?.targets ?? [];
  const occupied = new Set(scope.data?.occupied.map(([host, id]) => `${host}/${id}`));
  const preview = (t: Target | null) => {
    const runtimeId = scope.data?.discovery?.runtime.runtimeId;
    if (t && !runtimeId) return;
    save.run({
      requestId: crypto.randomUUID(),
      expectedRevision: bot.revision,
      target: t && runtimeId ? { hostId: t.hostId, id: t.id, runtimeId } : null,
    });
  };
  const stale = step && step.request.expectedRevision !== bot.revision;
  return {
    open,
    choices,
    occupied,
    preview,
    step,
    stale,
    confirm: () => {
      if (step && !stale)
        save.run({ ...step.request, confirmationId: step.preview.confirmationId });
    },
    change: () => {
      save.reset();
      setStep(null);
      setOpen(true);
    },
    close: () => {
      save.reset();
      setStep(null);
      setOpen(false);
    },
    busy: scope.busy || save.pending,
    error: save.error,
    retry: () => {
      if (save.input) save.run(save.input);
    },
  };
}
