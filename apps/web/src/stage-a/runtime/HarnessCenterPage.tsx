import { Button, SectionHeading } from "@rakazo/ui-web";
import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { LocalBrowserSettingsCard } from "../../components/local-browser/LocalBrowserSettingsCard";
import { useEventListener } from "../../lib/use-event-listener";
import { AgentConfigPanel, controls } from "./AgentConfigPanel";
import { BotBindingSection } from "./BotBindingSection";
import { ComputerResourceSection, ResourceHeader } from "./ComputerResourceSection";
import type { Center } from "./harness-api";
import { useHarnessCenter } from "./harness-api";
import type { Catalog, Computer } from "./harness-schemas";
import type { Selection } from "./harness-target-resolver";
import { completeTarget, resolveDraft } from "./harness-target-resolver";
import { ManagedDesktops } from "./ManagedDesktop";
import { WriteApprovalCard } from "./WriteApprovalCard";

export function DirectoryStatus({ center }: { center: Center }) {
  return (
    <div className={controls + " mx-auto w-full max-w-5xl space-y-3 p-4"}>
      <p role="status">{center.error ?? "正在核对电脑资源…"}</p>
      {center.error && (
        <Button variant="outline" disabled={center.busy} onClick={center.refresh}>
          刷新目录
        </Button>
      )}
    </div>
  );
}
export function DirectoryNotice({ center, data }: { center: Center; data: Catalog }) {
  return (
    <>
      {!center.writable && <p role="status">只读　{data.readOnlyReason ?? "运行服务暂不可用"}</p>}
      {data.partialErrors
        .filter(
          (e) => e.scope !== "node_probe" || !data.nodes.some((n) => n.deviceId === e.targetId),
        )
        .map((e) => (
          <div
            role="alert"
            key={e.scope + e.targetId}
            className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3"
          >
            部分资源未能读取　{e.message}
            <Button variant="outline" disabled={center.busy} onClick={center.refresh}>
              重试
            </Button>
          </div>
        ))}
    </>
  );
}
export function HarnessCenterPage({ uid }: { uid: string }) {
  const center = useHarnessCenter(uid);
  const location = useLocation();
  const navigate = useNavigate();
  const [local, setLocal] = useState(false);
  const open = () => setLocal(true);
  useEventListener<EventTarget, string>(window, "torchling-harness-open-pair", open);
  const requested = location.state?.openLocalPair === true;
  useLayoutEffect(() => {
    if (requested) {
      setLocal(true);
      void navigate(location.pathname, { replace: true, state: null });
    }
  }, [requested, location.pathname, navigate]);
  useLayoutEffect(() => {
    if (center.error || (center.data && !center.writable)) setLocal(false);
  }, [center.error, center.data, center.writable]);
  return center.data ? (
    <Workspace
      key={JSON.stringify([center.home, center.writable])}
      center={center}
      data={center.data}
      open={local}
      setOpen={setLocal}
    />
  ) : (
    <DirectoryStatus center={center} />
  );
}
function Workspace({
  center,
  data,
  open,
  setOpen,
}: {
  center: Center;
  data: Catalog;
  open: boolean;
  setOpen: (next: boolean) => void;
}) {
  const [device, setDevice] = useState<string>();
  const [draft, setDraft] = useState<Selection>();
  const local = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const selected =
    data.nodes.find((n) => n.deviceId === device) ??
    data.nodes.find((n) => n.online) ??
    data.nodes[0];
  const target = resolveDraft(selected, draft, !!draft);
  function select(node: Computer) {
    setDevice(node.deviceId);
    if (node.deviceId !== selected?.deviceId) setDraft(undefined);
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView?.({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      block: "start",
    });
  }
  return (
    <main
      aria-label="连接电脑与选择本地工具"
      className={controls + " flex min-h-0 min-w-0 flex-1 flex-col text-body-sm"}
    >
      <ResourceHeader center={center} data={data} open={open} />
      <div
        data-harness-scroll=""
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable_both-edges]"
      >
        <div className="mx-auto w-full max-w-5xl space-y-6 px-3 pt-4 pb-10 md:px-5">
          <DirectoryNotice center={center} data={data} />
          {center.writable &&
            center.approvals?.map(({ card, digest }) => (
              <WriteApprovalCard
                key={digest}
                card={card}
                decide={(answer, signal) => center.decide(card, digest, answer, signal)}
              />
            ))}
          <ManagedDesktops uid={data.uid} bots={data.bots} />
          <LocalBrowserSettingsCard uid={data.uid} spaceId={data.homeSpaceId} />
          <ComputerResourceSection {...{ center, data, selected, select, local, open, setOpen }} />
          <section
            ref={panel}
            tabIndex={-1}
            aria-label="配置智能体"
            className="scroll-mt-3 space-y-3 border-t pt-4"
          >
            <SectionHeading as="h2" variant="heading" className="text-heading3 font-semibold">
              2　配置智能体{selected && "　" + selected.name}
            </SectionHeading>
            {selected ? (
              <AgentConfigPanel
                key={selected.deviceId}
                node={selected}
                target={target}
                change={setDraft}
              />
            ) : (
              <p>连接电脑后查看可用智能体和模型。</p>
            )}
          </section>
          <BotBindingSection
            device={selected?.deviceId}
            data={data}
            center={center}
            target={completeTarget(target)}
          />
        </div>
      </div>
    </main>
  );
}
