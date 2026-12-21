import { toast } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PageLoading } from "../../components/PageLoading";
import { discardPrimedBootstrap, primeSpaceBootstrap } from "../../lib/bootstrap";
import { selectSpace } from "../../lib/query/rpc";
import { ShellPage } from "../Shell";
import { CompanyPrivateChat } from "../shell/chat/CompanyPrivateChat";

type Space = { id: string; kind: "private" | "project" | "shared" };
type Navigation = {
  spaces: Space[];
  publicBots: { id: string; name: string }[];
  welcome?: { space: string; bot: string; team: string } | null;
};
type Destination =
  | { kind: "shell" }
  | { kind: "bot"; id: string; name: string }
  | { kind: "error"; message: string };

export function CompanySpaceEntry() {
  const { projectId, publicId } = useParams();
  return (
    <DestinationPage
      key={JSON.stringify([projectId, publicId])}
      projectId={projectId}
      publicId={publicId}
    />
  );
}
function DestinationPage({ projectId, publicId }: { projectId?: string; publicId?: string }) {
  const navigate = useNavigate();
  const [target, setTarget] = useState<Destination | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    let prime: ReturnType<typeof primeSpaceBootstrap> | undefined;
    async function open() {
      const selected =
        import.meta.env.VITE_TORCHLING_V3 === "1" && !projectId && !publicId
          ? new URLSearchParams(window.location.search).get("privateBot")
          : null;
      const r = await fetch(
        selected ? "/api/v1/torchling/workspaces" : "/api/v1/torchling/workspaces?view=navigation",
        { cache: "no-store", signal: ac.signal },
      );
      if (!r.ok) throw Error("无法读取工作台");
      const nav: Navigation = await r.json();
      if (ac.signal.aborted) return;
      if (publicId) {
        const b = nav.publicBots.find((b) => b.id === publicId);
        if (!b) throw Error("此公共 Bot 不可访问");
        setTarget({ kind: "bot", ...b });
        return;
      }
      const space = projectId
        ? nav.spaces.find((s) => s.id === projectId && s.kind === "project")
        : nav.spaces.find((s) => s.kind === "private");
      if (!space) throw Error(projectId ? "你没有这个项目的访问权限" : "私人工作台不可用");
      prime = primeSpaceBootstrap(space.id);
      const bootstrap = await prime;
      if (ac.signal.aborted) return;
      if (bootstrap.me.spaceId !== space.id) throw Error("工作台身份核对失败");
      selectSpace(space.id);
      if (selected) {
        const { bots } = nav as Navigation & { bots?: { id: string; isMain: boolean }[] };
        const bot = bots?.find((b) => (selected === "main" ? b.isMain : b.id === selected));
        if (!bot) throw Error("当前私人 Bot 不可用");
        navigate(`/app/${encodeURIComponent(bot.id)}`, { replace: true });
        return;
      }
      if (!projectId && !window.location.search && nav.welcome?.space === space.id) {
        const key = `torchling:welcome:${nav.welcome.team}`;
        let first = false;
        try {
          first = localStorage.getItem(key) === null;
          if (first) localStorage.setItem(key, "1");
        } catch {
          /* The workspace remains usable without browser storage. */
        }
        if (first) {
          toast.success(
            "你的私人进化组织已就绪。需要开发软件时，可在「能力中心 → AI 组织管理」创建 Coding 组织。",
          );
          navigate(`/app/${encodeURIComponent(nav.welcome.bot)}`, { replace: true });
          return;
        }
      }
      setTarget({ kind: "shell" });
    }
    void open().catch((e) => {
      if (!ac.signal.aborted)
        setTarget({ kind: "error", message: e instanceof Error ? e.message : "打开失败" });
    });
    return () => {
      ac.abort();
      if (prime) discardPrimedBootstrap(prime);
    };
  }, [projectId, publicId, navigate]);
  if (!target) return <PageLoading />;
  if (target.kind === "shell") return <ShellPage />;
  return (
    <div className="flex h-full flex-col">
      <header className="border-b bg-background px-4 py-2">
        <Link
          className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-body-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          to="/app"
        >
          <span aria-hidden="true">←</span>返回私人工作台
        </Link>
      </header>
      {target.kind === "error" ? (
        <p role="alert" className="p-5">
          {target.message}
        </p>
      ) : (
        <CompanyPrivateChat bot={target.id} name={target.name} openMenu={() => navigate("/app")} />
      )}
    </div>
  );
}
