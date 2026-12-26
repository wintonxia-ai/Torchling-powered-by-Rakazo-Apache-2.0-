import {
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Switch,
  Textarea,
} from "@rakazo/ui-web";
import { ArrowRight, Check, Link2Off, ShieldCheck, X } from "lucide-react";
import type { ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useEventListener } from "../../../../lib/use-event-listener";
import { labels } from "../Builder";
import type { Inspect } from "./FlowCanvas";
import { ink, paper } from "./FlowCanvas";
import { autoLayout, canConnect, syncPolicies, topology } from "./layout";
import type { AllowedField, DisplayGraph, Edge, Flow, Graph, Node, Space } from "./schemas";
import { label, nodeLabel, spaceLabel } from "./schemas";

export function Drawer({
  title,
  inspector = false,
  close,
  children,
  feedback,
}: {
  title: string;
  inspector?: boolean;
  close: () => void;
  children: ReactNode;
  feedback?: ReactNode;
}) {
  const [origin] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const [mobile, resize] = useState(() => window.innerWidth < 768);
  useEventListener(inspector ? window : null, "resize", () => resize(window.innerWidth < 768));
  useEventListener(inspector && !mobile ? window : null, "keydown", (event) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      document.querySelector('[role="dialog"],[role="listbox"],[role="alertdialog"]')
    )
      return;
    event.preventDefault();
    close();
  });
  if (inspector && !mobile)
    return (
      <aside
        aria-label={title}
        data-testid="floating-inspector"
        className="absolute right-3 top-3 z-20 flex min-w-0 flex-col rounded-2xl border border-border bg-card shadow-lg"
        style={{ width: "clamp(348px,25vw,380px)", bottom: 72 }}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
          <SectionHeading variant="title">{title}</SectionHeading>
          <Button size="icon" aria-label="关闭" variant="ghost" onClick={close}>
            <X />
          </Button>
        </div>
        {feedback && <div className="px-4 pt-3">{feedback}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere]">
          {children}
        </div>
      </aside>
    );
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        data-testid={inspector ? "mobile-inspector" : undefined}
        aria-modal="true"
        initialFocus={
          inspector
            ? () =>
                document.querySelector<HTMLTextAreaElement>(
                  '[data-testid="mobile-inspector"] textarea[aria-label="交接要求"]',
                ) ?? true
            : undefined
        }
        style={{
          width: inspector ? "100vw" : "min(100vw, 430px)",
          maxWidth: "100vw",
          background: paper,
          color: ink,
          ...(inspector
            ? {
                height: "100dvh",
                paddingTop: "env(safe-area-inset-top)",
                paddingBottom: "env(safe-area-inset-bottom)",
              }
            : {}),
        }}
        className="gap-0"
        finalFocus={() =>
          origin?.isConnected
            ? origin
            : (document.querySelector<HTMLButtonElement>("[data-cwf-home]") ?? false)
        }
      >
        <SheetHeader className="flex-row items-center justify-between px-6 py-5">
          <SheetTitle className="text-heading2 font-semibold">{title}</SheetTitle>
          <Button
            size={inspector ? "xl" : "icon-lg"}
            aria-label="关闭"
            variant="ghost"
            onClick={close}
          >
            <X />
          </Button>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-6 pb-6 [overflow-wrap:anywhere]">
          {feedback}
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
export function Labeled({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Field>
      <FieldLabel>{title}</FieldLabel>
      {children}
    </Field>
  );
}
export type Design = { name: string; description: string; graph: Graph };
type Props = {
  choice: Inspect;
  modified: () => void;
  confirmDisconnect?: boolean;
  openInternalWorkflow: (spaceId: string) => void;
  graph: DisplayGraph;
  design?: Design;
  spaces: Space[];
  flow?: Flow;
  apply: (draft: Design) => void;
  disconnect?: (id: string) => void;
  archive?: () => void;
  close: () => void;
  feedback?: ReactNode;
  disabled: boolean;
};
export function InspectorDrawer(props: Props) {
  const { choice, close, graph, design, feedback } = props;
  const n = choice.kind === "node" ? graph.nodes.find((x) => x.nodeId === choice.id) : null;
  const e = choice.kind === "edge" ? graph.edges.find((x) => x.edgeId === choice.id) : null;
  const titles = {
    new: "添加节点",
    node: "节点详情",
    connect: "添加连线",
    edge: "连线设置",
    details: "流程设置",
  };
  const writable = !!design;
  return (
    <Drawer
      inspector
      title={!writable && e ? "连线详情" : titles[choice.kind]}
      close={close}
      feedback={feedback}
    >
      {design ? (
        <fieldset disabled={props.disabled} className="min-w-0">
          {choice.kind === "details" ? (
            <Details {...props} design={design} />
          ) : choice.kind === "node" || choice.kind === "new" ? (
            <NodeEditor
              {...props}
              design={design}
              current={design.graph.nodes.find((item) => item.nodeId === n?.nodeId)}
            />
          ) : (
            <EdgeEditor
              {...props}
              design={design}
              current={design.graph.edges.find((item) => item.edgeId === e?.edgeId)}
            />
          )}
        </fieldset>
      ) : n ? (
        <>
          <strong>{label(n.title)}</strong>
          <p>
            {spaceLabel(n)}　{label(n.assigneeLabel)}
          </p>
          <p>{label(n.duty)}</p>
        </>
      ) : e ? (
        <>
          <strong>
            {nodeLabel(graph, e.fromNodeId)} → {nodeLabel(graph, e.toNodeId)}
          </strong>
          <p>{label(e.contract)}</p>
          <p>{e.allowedFields.map((k) => labels[k]).join("、")}</p>
          <p>{e.requireReview ? "需审批" : "直接交接"}</p>
        </>
      ) : null}
    </Drawer>
  );
}
function Details({
  design,
  apply,
  archive,
  disabled,
  feedback,
  modified,
}: Props & { design: Design }) {
  const [name, rename] = useState(design.name);
  const [description, setDescription] = useState(design.description);
  const [ask, confirm] = useState(false);
  return (
    <FieldGroup>
      <Labeled title="工作流名称">
        <Input
          size="lg"
          aria-label="工作流名称"
          value={name}
          onChange={(e) => {
            modified();
            rename(e.target.value);
          }}
        />
      </Labeled>
      <Labeled title="说明">
        <Textarea
          aria-label="说明"
          value={description}
          onChange={(e) => {
            modified();
            setDescription(e.target.value);
          }}
        />
      </Labeled>
      <Button
        size="lg"
        variant="secondary"
        className="sticky bottom-0 z-10"
        disabled={!name.trim()}
        onClick={() => apply({ ...design, name: name.trim(), description })}
      >
        应用设置
      </Button>
      {archive && (
        <Button size="lg" variant="ghost" onClick={() => confirm(true)}>
          归档流程
        </Button>
      )}
      {archive && ask && (
        <TorchlingModal
          title="归档流程"
          onClose={() => confirm(false)}
          footer={
            <Button size="lg" variant="destructive" disabled={disabled} onClick={archive}>
              确认归档
            </Button>
          }
        >
          {feedback}归档后将收回全部连线授权并暂停在途任务。
        </TorchlingModal>
      )}
    </FieldGroup>
  );
}
export function assigned(s: Space) {
  const who = s.assignees.find((x) => x.isLeader) ?? s.assignees[0];
  return {
    spaceId: s.spaceId,
    spaceKind: s.spaceKind,
    partyKey: s.partyKey,
    spaceName: s.name,
    assigneeLabel: who?.name ?? s.ownerName,
    assigneeBotId: who?.kind === "bot" ? who.id : null,
    assigneeUserId: who?.kind === "bot" ? null : (who?.id ?? s.ownerId),
  };
}
function toggle<T>(items: T[], id: T) {
  return items.includes(id) ? items.filter((item) => item !== id) : [...items, id];
}
function NodeEditor({
  modified,
  current,
  design,
  spaces,
  apply,
}: Props & { current?: Node; design: Design }) {
  const { graph } = design;
  const [n, change] = useState<Node | undefined>(
    () =>
      current ??
      (spaces[0]
        ? {
            ...assigned(spaces[0]),
            nodeId: `n_${crypto.randomUUID()}`,
            title: "",
            duty: "",
            joinMode: "all",
            initiatorPolicy: { mode: "start_space_members", principalIds: [] },
            x: 0,
            y: 0,
          }
        : undefined),
  );
  const guidance = "跨组织工作流需连接 2 个不同的 AI 组织或共享空间";
  if (!n) return <p>暂无可用空间。{guidance}</p>;
  const space = spaces.find((s) => s.spaceId === n.spaceId);
  const people = space ? [...space.assignees] : [];
  if (space && !people.some((p) => p.id === space.ownerId))
    people.push({ id: space.ownerId, name: space.ownerName, kind: "user" });
  const incoming = topology(graph).before.get(n.nodeId)?.length ?? 0;
  const policy = n.initiatorPolicy;
  const patch = (value: Partial<Node>) => {
    modified();
    change({ ...n, ...value });
  };
  const forbidden = (id: string) =>
    graph.edges.some(
      (e) =>
        (e.fromNodeId === n.nodeId || e.toNodeId === n.nodeId) &&
        graph.nodes.some(
          (other) =>
            other.nodeId === (e.fromNodeId === n.nodeId ? e.toNodeId : e.fromNodeId) &&
            other.spaceId === id,
        ),
    );
  const isolated = !graph.edges.some((e) => e.fromNodeId === n.nodeId || e.toNodeId === n.nodeId);
  return (
    <FieldGroup className="gap-5">
      <Labeled title="节点名称">
        <Input
          size="lg"
          aria-label="节点名称"
          value={n.title}
          onChange={(e) => patch({ title: e.target.value })}
        />
      </Labeled>
      <Labeled title="所属空间">
        <OptionSelect
          aria-label="所属空间"
          size="lg"
          options={[
            ...(!space ? [{ value: n.spaceId, label: spaceLabel(n) }] : []),
            ...spaces.map((s) => ({
              value: s.spaceId,
              label: (s.spaceKind === "ai_org" ? "「AI 组织」" : "「共享空间」") + label(s.name),
              disabled: forbidden(s.spaceId),
            })),
          ]}
          value={n.spaceId}
          onValueChange={(id) => {
            const next = spaces.find((s) => s.spaceId === id);
            if (next && id !== n.spaceId)
              patch({
                ...assigned(next),
                initiatorPolicy: incoming
                  ? null
                  : { mode: "start_space_members", principalIds: [] },
              });
          }}
        />
        {spaces.length < 2 && <p className="text-body-sm text-muted-foreground">{guidance}</p>}
      </Labeled>
      <Labeled title="负责人">
        <OptionSelect
          size="lg"
          aria-label="负责人"
          placeholder={label(n.assigneeLabel)}
          value={
            people.some((p) => p.id === (n.assigneeBotId ?? n.assigneeUserId))
              ? (n.assigneeBotId ?? n.assigneeUserId)
              : null
          }
          options={people.map((p) => ({ value: p.id, label: label(p.name) }))}
          disabled={!people.length}
          onValueChange={(id) => {
            const who = people.find((p) => p.id === id);
            if (who)
              patch({
                assigneeLabel: who.name,
                assigneeBotId: who.kind === "bot" ? id : null,
                assigneeUserId: who.kind === "user" ? id : null,
              });
          }}
        />
      </Labeled>
      <Labeled title="职责">
        <Textarea
          aria-label="职责"
          value={n.duty}
          onChange={(e) => patch({ duty: e.target.value })}
        />
      </Labeled>
      {incoming > 1 && (
        <Labeled title="汇聚方式">
          <OptionSelect
            size="lg"
            aria-label="汇聚方式"
            value={n.joinMode}
            options={[
              { value: "all", label: "全部到齐" },
              { value: "any", label: "任一路到达" },
            ]}
            onValueChange={(joinMode) => patch({ joinMode })}
          />
        </Labeled>
      )}
      {!incoming && (
        <>
          <Labeled title="谁能发起">
            <OptionSelect
              size="lg"
              aria-label="谁能发起"
              value={policy?.mode ?? "start_space_members"}
              options={[
                { value: "start_space_members", label: "起点空间成员" },
                { value: "designated_principals", label: "指定成员" },
              ]}
              onValueChange={(mode) => patch({ initiatorPolicy: { mode, principalIds: [] } })}
            />
          </Labeled>
          {policy?.mode === "designated_principals" && (
            <div className="flex flex-col gap-2">
              {people.map((p) => (
                <FieldLabel key={p.id} className="py-2">
                  <Checkbox
                    checked={policy.principalIds.includes(p.id)}
                    onCheckedChange={() =>
                      patch({
                        initiatorPolicy: {
                          ...policy,
                          principalIds: toggle(policy.principalIds, p.id),
                        },
                      })
                    }
                  />
                  {label(p.name)}
                </FieldLabel>
              ))}
              {policy.principalIds.some((id) => !people.some((p) => p.id === id)) && (
                <p>已保留原指定成员</p>
              )}
            </div>
          )}
        </>
      )}
      <Button
        size="lg"
        variant="secondary"
        className="sticky bottom-0 z-10"
        disabled={
          !n.title.trim() ||
          !n.duty.trim() ||
          (policy?.mode === "designated_principals" && !policy.principalIds.length)
        }
        onClick={() => {
          const node = { ...n, title: n.title.trim(), duty: n.duty.trim() };
          const next = syncPolicies({
            ...graph,
            nodes: current
              ? graph.nodes.map((item) => (item.nodeId === n.nodeId ? node : item))
              : [...graph.nodes, node],
          });
          apply({ ...design, graph: current ? next : autoLayout(next) });
        }}
      >
        {current ? "应用修改" : "添加到画布"}
      </Button>
      {current && (
        <Button
          size="lg"
          variant="ghost"
          disabled={!isolated}
          onClick={() =>
            apply({
              ...design,
              graph: { ...graph, nodes: graph.nodes.filter((item) => item.nodeId !== n.nodeId) },
            })
          }
        >
          {isolated ? "移除节点" : "断开相邻连线后可移除节点"}
        </Button>
      )}
    </FieldGroup>
  );
}
function EdgeEditor({
  openInternalWorkflow,
  modified,
  confirmDisconnect,
  current,
  choice,
  design,
  apply,
  disconnect,
  disabled,
  feedback,
  flow,
}: Props & { current?: Edge; design: Design }) {
  const { graph } = design;
  const routed = useInRouterContext();
  const contract = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!confirmDisconnect) contract.current?.focus({ preventScroll: true });
  }, [confirmDisconnect]);
  const [edge, update] = useState<Edge>(
    () =>
      current ?? {
        edgeId: `e_${crypto.randomUUID()}`,
        fromNodeId: choice.kind === "connect" ? (choice.source ?? "") : "",
        toNodeId: choice.kind === "connect" ? (choice.target ?? "") : "",
        allowedFields: ["title"],
        conditionLabel: "",
        contract: "",
        requireReview: false,
        grantActive: false,
      },
  );
  const from = graph.nodes.find((n) => n.nodeId === edge.fromNodeId);
  const targets = graph.nodes.filter((n) => from && canConnect(graph, from, n));
  const sameSpaceOnly = Boolean(
    !current &&
      from &&
      targets.length === 0 &&
      graph.nodes.some((n) => n.nodeId !== from.nodeId && n.spaceId === from.spaceId) &&
      !graph.nodes.some((n) => n.spaceId !== from.spaceId),
  );
  const noOtherSpaceTargets = Boolean(!current && from && targets.length === 0);
  const missingReasons: string[] = [];
  if (!current) {
    if (!from) {
      missingReasons.push("请先选择「来源节点」");
    } else if (!targets.length) {
      missingReasons.push(
        sameSpaceOnly
          ? "当前画布节点均在同一空间，跨组织连线需连接不同空间的节点"
          : "当前来源节点暂无可连接的其他空间节点（已连线、同空间或会形成环路）",
      );
    } else if (!targets.some((t) => t.nodeId === edge.toNodeId)) {
      missingReasons.push("请选择「目标节点」");
    }
  }
  if (!edge.contract.trim()) {
    missingReasons.push("请填写必填项「交接要求」");
  }
  if (!edge.allowedFields.includes("title")) {
    missingReasons.push("需保留「任务标题」字段");
  }
  const canSubmit = missingReasons.length === 0;
  const patch = (value: Partial<Edge>) => {
    modified();
    update({ ...edge, ...value });
  };
  const [confirm, ask] = useState(!!confirmDisconnect);
  const last = !!disconnect && graph.edges.length === 1;
  const option = (n: Node) => ({ value: n.nodeId, label: `${label(n.title)}（${spaceLabel(n)}）` });
  const names = Object.keys(labels) as AllowedField[];
  return (
    <FieldGroup className="gap-5">
      {current ? (
        <div className="flex items-center gap-3 text-heading3 font-semibold">
          <span>{nodeLabel(graph, edge.fromNodeId)}</span>
          <ArrowRight size={17} />
          <span>{nodeLabel(graph, edge.toNodeId)}</span>
        </div>
      ) : (
        <>
          <Labeled title="来源节点">
            <OptionSelect
              size="lg"
              aria-label="来源节点"
              placeholder="选择来源"
              value={edge.fromNodeId || null}
              options={graph.nodes.map(option)}
              onValueChange={(id) => patch({ fromNodeId: id, toNodeId: "" })}
            />
          </Labeled>
          <Labeled title="目标节点">
            <OptionSelect
              size="lg"
              aria-label="目标节点"
              disabled={!targets.length}
              placeholder={from && !targets.length ? "没有可连接的其他空间" : "选择其他空间的节点"}
              value={edge.toNodeId || null}
              options={targets.map(option)}
              onValueChange={(id) => patch({ toNodeId: id })}
            />
          </Labeled>
          {noOtherSpaceTargets && (
            <div
              role="status"
              data-testid="cross-org-same-space-guidance"
              className="rounded-xl border border-border bg-muted/60 px-3.5 py-3 text-body-sm leading-6 text-muted-foreground"
            >
              <p className="font-medium text-foreground">
                {sameSpaceOnly
                  ? "同空间多席位不可在跨组织画布直接连线"
                  : "当前来源节点暂无可连接的其他空间节点"}
              </p>
              <p className="mt-1">
                跨组织工作流仅连接不同空间或组织；若需配置同一 AI 组织内多席位流转，请前往对应 AI
                组织的内部工作流进行编排。
              </p>
              {from && (
                <Button variant="link" onClick={() => openInternalWorkflow(from.spaceId)}>
                  组织内部工作流
                  <ArrowRight size={14} aria-hidden />
                </Button>
              )}
              {routed ? (
                <Link
                  to="/w/org/ai-orgs"
                  data-testid="cross-org-goto-ai-orgs"
                  className="underline"
                >
                  查看 AI 组织
                </Link>
              ) : (
                <a href="/w/org/ai-orgs" data-testid="cross-org-goto-ai-orgs" className="underline">
                  查看 AI 组织
                </a>
              )}
            </div>
          )}
        </>
      )}
      <p className="flex items-start gap-2 text-body-sm leading-6 text-muted-foreground">
        <ShieldCheck className="mt-1 shrink-0" size={16} />
        {current?.grantActive && flow?.status === "active"
          ? "已授权，沿此方向仅传递以下内容。"
          : "流程启用后，这条连线将自动授权。"}
      </p>
      <Labeled title="允许传递的内容">
        <div className="grid grid-cols-2 gap-2">
          {names.map((k) => (
            <FieldLabel style={{ background: "transparent" }} className="py-2" key={k}>
              <Checkbox
                aria-label={labels[k]}
                disabled={k === "title"}
                checked={k === "title" || edge.allowedFields.includes(k)}
                onCheckedChange={() =>
                  k !== "title" && patch({ allowedFields: toggle(edge.allowedFields, k).sort() })
                }
              />
              {labels[k]}
            </FieldLabel>
          ))}
        </div>
      </Labeled>
      <Labeled title="交接要求 *">
        <Textarea
          ref={contract}
          aria-label="交接要求"
          required
          placeholder="请填写交接交付物与验收标准，例如：提交脱敏需求单并由目标空间确认"
          value={edge.contract}
          onChange={(e) => patch({ contract: e.target.value })}
        />
      </Labeled>
      <Labeled title="分支说明（选填）">
        <Input
          size="lg"
          aria-label="分支说明"
          value={edge.conditionLabel}
          onChange={(e) => patch({ conditionLabel: e.target.value })}
        />
      </Labeled>
      <FieldLabel style={{ background: "transparent" }} className="w-full justify-between py-2">
        交接前需接收方审批
        <Switch
          aria-label="交接前需接收方审批"
          checked={edge.requireReview}
          onCheckedChange={(requireReview) => patch({ requireReview })}
        />
      </FieldLabel>
      {!canSubmit && (
        <p
          role="status"
          data-testid="edge-missing-reasons"
          className="rounded-lg border border-border bg-muted/60 px-3 py-2 text-body-sm leading-6 text-muted-foreground"
        >
          {`尚不可${current ? "应用修改" : "建立连线"}：${missingReasons.join("；")}`}
        </p>
      )}
      <Button
        size="lg"
        variant="secondary"
        className="sticky bottom-0 z-10"
        disabled={!canSubmit}
        onClick={() => {
          const edges = current
            ? graph.edges.map((e) => (e.edgeId === edge.edgeId ? edge : e))
            : [...graph.edges, edge];
          const next = syncPolicies({ ...graph, edges });
          apply({ ...design, graph: current ? next : autoLayout(next) });
        }}
      >
        <Check />
        {current ? "应用修改" : "建立连线"}
      </Button>
      {current && (
        <Button size="lg" variant="ghost" onClick={() => ask(true)}>
          <Link2Off />
          断开连线
        </Button>
      )}
      {confirm && (
        <TorchlingModal
          size="sm"
          title={last ? "断开并暂停流程" : "断开连线"}
          onClose={() => ask(false)}
          footer={
            <>
              <Button size="lg" variant="ghost" onClick={() => ask(false)}>
                取消
              </Button>
              <Button
                size="lg"
                variant="destructive"
                disabled={disabled}
                onClick={() => {
                  ask(false);
                  if (last) disconnect(edge.edgeId);
                  else
                    apply({
                      ...design,
                      graph: syncPolicies({
                        ...graph,
                        edges: graph.edges.filter((e) => e.edgeId !== edge.edgeId),
                      }),
                    });
                }}
              >
                确认断开
              </Button>
            </>
          }
        >
          {feedback}
          {last
            ? "这是最后一条连线，断开将立即停用流程、收回授权并暂停在途任务。"
            : "保存更改后，原有授权将收回。请检查其他节点是否仍可到达。"}
        </TorchlingModal>
      )}
    </FieldGroup>
  );
}
