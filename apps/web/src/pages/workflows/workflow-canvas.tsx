import type { DraftNode, NodeKind, WorkflowDraft } from "@rakazo/contracts";
import { workflowMethodNames, workflowNodeNames } from "@rakazo/contracts";
import { Button, Field, FieldLabel, Input, OptionSelect, Textarea } from "@rakazo/ui-web";
import { ArrowRight, LayoutGrid, Plus, Unlink } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

const width = 142,
  height = 52;
export function makeNode(kind: NodeKind, x: number, y: number): DraftNode {
  return {
    id: crypto.randomUUID(),
    kind,
    name: workflowNodeNames[kind],
    x,
    y,
    botId: "",
    role: "",
    input: "",
    output: "",
    criteria: "",
  };
}
function layout(d: WorkflowDraft) {
  const layers = new Map<string, number>();
  const edges = d.edges.filter((e) => !e.maxReturns);
  for (let pass = 0; pass < d.nodes.length; pass++) {
    const before = layers.size;
    for (const n of d.nodes) {
      if (layers.has(n.id)) continue;
      const parents = edges.filter((e) => e.to === n.id);
      if (parents.every((e) => layers.has(e.from)))
        layers.set(n.id, Math.max(0, ...parents.map((e) => 1 + (layers.get(e.from) ?? 0))));
    }
    if (layers.size === before) break;
  }
  const connected = new Set(d.edges.flatMap((edge) => [edge.from, edge.to]));
  let nextColumn =
    Math.max(-1, ...d.nodes.filter((n) => connected.has(n.id)).map((n) => layers.get(n.id) ?? 0)) +
    1;
  for (const node of d.nodes) if (!connected.has(node.id)) layers.set(node.id, nextColumn++);
  const rows = new Map<number, number>();
  const bandHeight = Math.max(
    1,
    ...Array.from(
      new Set(layers.values()),
      (level) => d.nodes.filter((n) => (layers.get(n.id) ?? 0) === level).length,
    ),
  );
  return d.nodes.map((n) => {
    const column = layers.get(n.id) ?? 0,
      row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    return {
      ...n,
      x: 24 + (column % 32) * 180,
      y: 24 + (row + Math.floor(column / 32) * bandHeight) * 92,
    };
  });
}
export function WorkflowCanvas({
  draft: d,
  change,
  bots,
  request,
}: {
  draft: WorkflowDraft;
  change: (d: WorkflowDraft) => void;
  bots: { id: string; name: string }[];
  request: (url: string, init?: RequestInit) => Promise<Response>;
}) {
  const fieldId = useId();
  const [active, select] = useState<string | null>(null),
    [link, setLink] = useState(false);
  const [zoom, setZoom] = useState(1);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const board = useRef<HTMLFieldSetElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const measure = () => setViewportWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const drag = useRef<{
    id: string;
    pointer: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);
  const [preview, setPreview] = useState<{ id: string; x: number; y: number } | null>(null);
  const displayed = preview
    ? d.nodes.map((node) =>
        node.id === preview.id ? { ...node, x: preview.x, y: preview.y } : node,
      )
    : d.nodes;
  const skipClick = useRef(false);
  function draggedPosition(event: React.PointerEvent) {
    const item = drag.current,
      rect = board.current?.getBoundingClientRect();
    if (!item || !rect || item.pointer !== event.pointerId) return null;
    if (!item.moved && Math.hypot(event.clientX - item.startX, event.clientY - item.startY) < 4)
      return null;
    item.moved = true;
    const limit = (v: number) => Math.max(0, Math.min(8000, Math.round(v)));
    return {
      id: item.id,
      x: limit((event.clientX - rect.left) / zoom - item.offsetX),
      y: limit((event.clientY - rect.top) / zoom - item.offsetY),
    };
  }
  const n = d.nodes.find((n) => n.id === active);
  type GatewayOption = {
    kind: NonNullable<DraftNode["gatewayKind"]>;
    output: string;
    criteria: string;
    bot: string;
    name: string;
    roleId: string;
    role: string;
    target: NonNullable<DraftNode["gatewayTarget"]>;
  };
  const [gatewayOptions, setGatewayOptions] = useState<GatewayOption[] | null>(null);
  const [gatewayNotices, setGatewayNotices] = useState<string[]>([]);
  const [gatewayError, setGatewayError] = useState(false);
  const engineering = n?.kind === "ENGINEERING_TASK";
  useEffect(() => {
    if (!engineering) return;
    const abort = new AbortController();
    setGatewayOptions(null);
    setGatewayError(false);
    setGatewayNotices([]);
    void request("/api/v1/torchling/workflow-drafts?gateway=1", { signal: abort.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        return res.json();
      })
      .then((data) => {
        if (!abort.signal.aborted) {
          setGatewayOptions(data.options);
          setGatewayNotices(data.notices ?? []);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setGatewayError(true);
      });
    return () => abort.abort();
  }, [engineering, request]);
  const botId = n?.kind === "BOT_TASK" ? n.botId : "";
  const [result, setResult] = useState<{
    botId: string;
    roles: {
      id: string;
      name: string;
      output: string;
      criteria: string;
      methods?: { name: string; digest: string }[];
    }[];
    failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!botId) return;
    const controller = new AbortController();
    void request(`/api/v1/torchling/workflow-drafts?bot=${encodeURIComponent(botId)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error();
        return response.json();
      })
      .then((body) => {
        if (!controller.signal.aborted) setResult({ botId, roles: body.roles, failed: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ botId, roles: [], failed: true });
      });
    return () => controller.abort();
  }, [botId, request]);
  const choices = result?.botId === botId ? result.roles : [];
  function roleDefaults(node: DraftNode, next?: Pick<DraftNode, "output" | "criteria">) {
    const previous =
      node.kind === "ENGINEERING_TASK"
        ? gatewayOptions?.find((o) => o.bot === node.botId && o.roleId === node.assignmentRoleId)
        : choices.find((r) => r.id === node.assignmentRoleId);
    const overrides =
      node.roleFieldOverrides ??
      (["output", "criteria"] as const).filter(
        (key) => Boolean(node[key]) && node[key] !== previous?.[key],
      );
    return {
      roleFieldOverrides: overrides,
      output: overrides.includes("output") ? node.output : (next?.output ?? ""),
      criteria: overrides.includes("criteria") ? node.criteria : (next?.criteria ?? ""),
    };
  }
  function edit(p: Partial<DraftNode>) {
    change({ ...d, nodes: d.nodes.map((a) => (a.id === active ? { ...a, ...p } : a)) });
  }
  function add(kind: NodeKind, x: number, y: number) {
    if (d.nodes.length >= 80) return;
    const next = makeNode(kind, x, y);
    change({ ...d, nodes: [...d.nodes, next] });
    select(next.id);
    setLink(false);
  }
  function choose(id: string) {
    if (link && active && id !== active && !d.edges.some((e) => e.from === active && e.to === id)) {
      change({ ...d, edges: [...d.edges, { from: active, to: id, condition: "", maxReturns: 0 }] });
      setLink(false);
    } else {
      select(id);
      setLink(false);
    }
  }
  const w = Math.max(
      580,
      Math.floor(viewportWidth / zoom),
      ...displayed.map((n) => n.x + width + 48),
    ),
    h = Math.max(290, ...displayed.map((n) => n.y + height + 48));
  const nodes = new Map(displayed.map((n) => [n.id, n]));
  const botNames = new Map(bots.map((b) => [b.id, b.name]));
  const available = choices.find((r) => r.id === n?.assignmentRoleId)?.methods ?? [];
  const wanted = workflowMethodNames(n?.input ?? "");
  function toggleMethod(name: string, checked: boolean) {
    if (!n) return;
    const input = checked
      ? [`使用自训技能：${name}`, n.input].filter(Boolean).join("\n")
      : n.input
          .split(/\r?\n/)
          .filter((line) => !workflowMethodNames(line).includes(name))
          .join("\n");
    edit({ input });
  }
  const inspector = useRef<HTMLElement>(null);
  function inspect(id: string) {
    select(id);
    setLink(false);
    requestAnimationFrame(() => inspector.current?.focus());
  }
  function drop(e: React.DragEvent) {
    e.preventDefault();
    const rect = board.current?.getBoundingClientRect();
    if (!rect) return;
    const x = Math.min(8000, Math.max(0, Math.round((e.clientX - rect.left) / zoom - width / 2))),
      y = Math.min(8000, Math.max(0, Math.round((e.clientY - rect.top) / zoom - height / 2)));
    const kind = e.dataTransfer.getData("application/torchling-kind");
    if (Object.hasOwn(workflowNodeNames, kind)) {
      add(kind as NodeKind, x, y);
      return;
    }
  }
  return (
    <div className="space-y-3">
      <fieldset className="flex flex-wrap items-center gap-1" aria-label="节点面板">
        {Object.entries(workflowNodeNames).map(([k, label]) => (
          <Button
            key={k}
            draggable
            onDragStart={(e) => e.dataTransfer.setData("application/torchling-kind", k)}
            variant="ghost"
            size="xs"
            disabled={d.nodes.length >= 80}
            onClick={() =>
              add(
                k as NodeKind,
                24 + (d.nodes.length % 3) * 175,
                24 + Math.floor(d.nodes.length / 3) * 84,
              )
            }
          >
            <Plus />
            {label}
          </Button>
        ))}
        <Button size="xs" variant="outline" onClick={() => change({ ...d, nodes: layout(d) })}>
          <LayoutGrid />
          横向排列
        </Button>
      </fieldset>
      <label htmlFor={`${fieldId}-zoom`} className="inline-flex items-center gap-2 text-caption">
        画布缩放
        <OptionSelect
          id={`${fieldId}-zoom`}
          aria-label="画布缩放"
          value={String(zoom)}
          onValueChange={(value) => setZoom(Number(value))}
          options={[0.5, 0.75, 1, 1.25, 1.5].map((z) => ({
            value: String(z),
            label: `${z * 100}%`,
          }))}
          className="w-auto"
          size="sm"
        />
      </label>
      <div
        ref={viewport}
        className="max-h-[42vh] overflow-auto rounded-xl border bg-background"
        onPointerDown={(e) => {
          if (
            e.button !== 0 ||
            e.pointerType !== "mouse" ||
            (e.target as Element).closest("button")
          )
            return;
          const v = e.currentTarget;
          pan.current = { x: e.clientX, y: e.clientY, left: v.scrollLeft, top: v.scrollTop };
          v.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const v = e.currentTarget,
            s = pan.current;
          if (s) {
            v.scrollLeft = s.left + s.x - e.clientX;
            v.scrollTop = s.top + s.y - e.clientY;
          }
        }}
        onLostPointerCapture={() => {
          pan.current = null;
        }}
      >
        <div style={{ width: w * zoom, height: h * zoom, overflow: "hidden" }}>
          <fieldset
            ref={board}
            aria-label="流程画布"
            className="relative"
            style={{
              width: w,
              height: h,
              transform: `scale(${zoom})`,
              transformOrigin: "top left",
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={drop}
          >
            <svg
              aria-hidden
              className="pointer-events-none absolute inset-0 text-muted-foreground"
              width={w}
              height={h}
            >
              <defs>
                <marker
                  id="wf-arrow"
                  orient="auto"
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3"
                >
                  <path d="M0,0 L6,3 L0,6" fill="none" stroke="currentColor" />
                </marker>
              </defs>
              {d.edges.map((e) => {
                const a = nodes.get(e.from),
                  b = nodes.get(e.to);
                if (!a || !b) return null;
                const right = b.x >= a.x,
                  x1 = a.x + (right ? width : 0),
                  x2 = b.x + (right ? 0 : width),
                  y1 = a.y + height / 2,
                  y2 = b.y + height / 2;
                return (
                  <path
                    key={e.from + e.to}
                    d={`M${x1},${y1} C${x1 + (right ? 30 : -30)},${y1} ${x2 + (right ? -30 : 30)},${y2} ${x2},${y2}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    markerEnd="url(#wf-arrow)"
                  />
                );
              })}
            </svg>
            {displayed.map((a) => (
              <button
                type="button"
                key={a.id}
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  drag.current = {
                    id: a.id,
                    pointer: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    offsetX: (e.clientX - rect.left) / zoom,
                    offsetY: (e.clientY - rect.top) / zoom,
                    moved: false,
                  };
                  skipClick.current = false;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const pos = draggedPosition(e);
                  if (pos) setPreview(pos);
                }}
                onPointerUp={(e) => {
                  const pos = draggedPosition(e);
                  if (pos) {
                    skipClick.current = true;
                    select(a.id);
                    setLink(false);
                    change({
                      ...d,
                      nodes: d.nodes.map((node) =>
                        node.id === pos.id ? { ...node, x: pos.x, y: pos.y } : node,
                      ),
                    });
                  }
                  drag.current = null;
                  setPreview(null);
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                  setPreview(null);
                }}
                aria-pressed={a.id === active}
                onClick={(e) => {
                  if (!skipClick.current || e.detail === 0) choose(a.id);
                  skipClick.current = false;
                }}
                className={
                  "absolute grid touch-none select-none cursor-grab active:cursor-grabbing place-content-center truncate rounded-xl border bg-card px-2 text-body-sm shadow-sm hover:bg-muted " +
                  (active === a.id ? "border-primary" : "border-border")
                }
                style={{ left: a.x, top: a.y, width, height }}
              >
                <span className="truncate">{a.name || workflowNodeNames[a.kind]}</span>
                {a.kind === "BOT_TASK" && (
                  <span className="truncate text-caption text-muted-foreground">
                    {botNames.get(a.botId) ?? "待指定 Bot"}
                  </span>
                )}
              </button>
            ))}
          </fieldset>
        </div>
      </div>
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer text-body-sm font-medium">分工与交接</summary>
        <ul className="mt-2 divide-y">
          {d.nodes
            .filter((node) => node.kind !== "END")
            .map((node) => {
              const outgoing = d.edges.filter((edge) => edge.from === node.id);
              return (
                <li className="py-2 text-body-sm" key={node.id}>
                  <Button variant="ghost" size="xs" onClick={() => inspect(node.id)}>
                    {node.name || workflowNodeNames[node.kind]}
                  </Button>
                  {node.kind === "BOT_TASK" && (
                    <span className="ml-2">
                      {botNames.get(node.botId) ?? "待指定 Bot"}
                      <span className="ms-2 text-muted-foreground">{node.role || "待选岗位"}</span>
                    </span>
                  )}
                  {node.output && (
                    <p className="break-words text-muted-foreground">交付物：{node.output}</p>
                  )}
                  {outgoing.length ? (
                    outgoing.map((edge) => {
                      const next = nodes.get(edge.to);
                      return (
                        <p key={edge.to} className="break-words text-muted-foreground">
                          {edge.condition || (node.kind === "CONDITION" ? "默认分支" : "下一步")} →{" "}
                          {next?.name || (next ? workflowNodeNames[next.kind] : "目标节点缺失")}
                          {next?.kind === "BOT_TASK" && (
                            <span className="ms-2 text-muted-foreground">
                              {botNames.get(next.botId) ?? "待指定 Bot"}
                            </span>
                          )}
                          {edge.maxReturns > 0 && (
                            <span className="ms-2 text-muted-foreground">
                              最多返工 {edge.maxReturns} 次
                            </span>
                          )}
                        </p>
                      );
                    })
                  ) : (
                    <p className="text-muted-foreground">待连接下一步</p>
                  )}
                </li>
              );
            })}
        </ul>
      </details>
      {link && <p role="status">点选目标节点以完成连线。</p>}
      {n && (
        <section
          ref={inspector}
          tabIndex={-1}
          aria-label="节点属性"
          className="space-y-3 rounded-xl border p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <strong className="mr-auto">{workflowNodeNames[n.kind]}属性</strong>
            <Button
              size="xs"
              variant="outline"
              disabled={n.kind === "END"}
              onClick={() => setLink(!link)}
            >
              <ArrowRight />
              {link ? "取消连线" : "连接到节点"}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                change({
                  ...d,
                  nodes: d.nodes.filter((a) => a.id !== active),
                  edges: d.edges.filter((e) => e.from !== active && e.to !== active),
                });
                select(null);
                setLink(false);
              }}
            >
              移除节点
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="wf-node-name">节点名称</FieldLabel>
              <Input
                id="wf-node-name"
                maxLength={120}
                value={n.name}
                onChange={(e) => edit({ name: e.target.value })}
              />
            </Field>
            {n.kind === "ENGINEERING_TASK" && (
              <Field>
                <FieldLabel htmlFor="wf-engineering-role">工程 Bot 与执行岗位</FieldLabel>
                <OptionSelect
                  id="wf-engineering-role"
                  value={
                    gatewayOptions?.some(
                      (o) => o.bot === n.botId && o.roleId === n.assignmentRoleId,
                    )
                      ? `${n.botId}|${n.assignmentRoleId}`
                      : null
                  }
                  placeholder={
                    gatewayError
                      ? "工程授权读取失败"
                      : gatewayOptions === null
                        ? "读取授权中…"
                        : gatewayOptions.length
                          ? "选择执行岗位"
                          : "没有可用的工程任职或目标授权"
                  }
                  options={(gatewayOptions ?? []).map((o) => ({
                    value: `${o.bot}|${o.roleId}`,
                    label: `${o.name}（${o.role}）`,
                  }))}
                  onValueChange={(key) => {
                    const o = gatewayOptions?.find((o) => `${o.bot}|${o.roleId}` === key);
                    if (o)
                      edit({
                        ...roleDefaults(n, o),
                        botId: o.bot,
                        role: o.role,
                        assignmentRoleId: o.roleId,
                        gatewayTarget: o.target,
                        gatewayKind: o.kind,
                      });
                  }}
                />
                {gatewayNotices.map((notice, i) => (
                  <p key={i} className="text-caption text-muted-foreground">
                    {notice}
                  </p>
                ))}
                <p className="text-caption text-muted-foreground">
                  {!n.gatewayTarget
                    ? "仅可使用执行 Bot 本人的长期授权。"
                    : n.gatewayKind === "add-boundary-test"
                      ? "在授权分支为 readme_title 添加空输入测试，返回变更、测试和提交记录。"
                      : "当前工程类型用于修复示例仓库 README 的 BOM。"}
                </p>
                {n.gatewayTarget && (
                  <p className="text-caption">
                    {n.gatewayTarget.project}
                    <span className="ms-2 text-muted-foreground">{n.gatewayTarget.repository}</span>
                    <span className="ms-2 text-muted-foreground">{n.gatewayTarget.branch}</span>
                  </p>
                )}
              </Field>
            )}
            {n.kind === "BOT_TASK" && (
              <>
                <Field>
                  <FieldLabel>允许本节点使用的工具</FieldLabel>
                  {(["skill_read", "read_workflow_input"] as const).map((tool) => (
                    <label key={tool} className="flex items-center gap-2 text-body-sm">
                      <input
                        type="checkbox"
                        checked={n.nodeTools?.includes(tool) ?? false}
                        onChange={(e) =>
                          edit({
                            nodeTools: e.target.checked
                              ? [...(n.nodeTools ?? []), tool]
                              : (n.nodeTools ?? []).filter((k) => k !== tool),
                          })
                        }
                      />
                      {tool === "skill_read" ? "读取本岗位可用技能" : "按需读取直接上游成果"}
                    </label>
                  ))}
                </Field>
                <Field>
                  <FieldLabel htmlFor="wf-bot">执行 Bot</FieldLabel>
                  <OptionSelect
                    id="wf-bot"
                    placeholder="选择 Bot"
                    value={n.botId || null}
                    options={bots.map((b) => ({ value: b.id, label: b.name }))}
                    onValueChange={(botId) =>
                      edit({ ...roleDefaults(n), botId, role: "", assignmentRoleId: undefined })
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="wf-role">执行岗位</FieldLabel>
                  <OptionSelect
                    id="wf-role"
                    value={
                      choices.some((r) => r.id === n.assignmentRoleId)
                        ? (n.assignmentRoleId ?? null)
                        : null
                    }
                    placeholder={
                      !botId
                        ? "先选择 Bot"
                        : result?.botId !== botId
                          ? "读取任职中…"
                          : result.failed
                            ? "读取任职失败"
                            : choices.length
                              ? "选择任职"
                              : "暂无有效任职"
                    }
                    options={choices.map((r) => ({ value: r.id, label: r.name }))}
                    onValueChange={(id) => {
                      const choice = choices.find((r) => r.id === id);
                      if (choice)
                        edit({
                          ...roleDefaults(n, choice),
                          assignmentRoleId: id,
                          role: choice.name,
                        });
                    }}
                  />
                  {n.assignmentRoleId &&
                    choices.some(
                      (r) => r.id === n.assignmentRoleId && (r.output || r.criteria),
                    ) && (
                      <p className="text-caption text-muted-foreground">
                        输出和完成标准可按本次任务修改。
                      </p>
                    )}
                  {n.role &&
                    (!n.assignmentRoleId ||
                      (result?.botId === botId &&
                        !result.failed &&
                        !choices.some((r) => r.id === n.assignmentRoleId))) && (
                      <span className="text-caption text-muted-foreground">
                        原岗位「{n.role}」待重新绑定
                      </span>
                    )}
                </Field>
              </>
            )}
            {n.kind !== "START" &&
              n.kind !== "END" &&
              (
                [
                  ["input", "输入", "例如：根据上一步提交的三份供应商报价，比较价格和交期。"],
                  ["output", "输出", "例如：交付一张对比表，列出供应商、报价、交期和资料出处。"],
                  [
                    "criteria",
                    "完成标准",
                    "例如：三家供应商均有记录；未提供的价格或交期标为「待确认」。",
                  ],
                ] as const
              )
                .filter(
                  ([key]) =>
                    n.kind !== "ENGINEERING_TASK" ||
                    n.gatewayKind === "add-boundary-test" ||
                    key !== "input",
                )
                .map(([key, label, example]) => (
                  <Field key={key}>
                    <FieldLabel htmlFor={`wf-${key}`}>
                      {engineering && key === "input" ? "本次工程目标" : label}
                    </FieldLabel>
                    <Textarea
                      id={`wf-${key}`}
                      rows={2}
                      placeholder={
                        engineering && key === "input"
                          ? "例如：覆盖 Markdown 为空字符串时的标题解析结果。"
                          : example
                      }
                      maxLength={1500}
                      value={n[key]}
                      onChange={(e) => {
                        const roleNode = n.kind === "BOT_TASK" || n.kind === "ENGINEERING_TASK";
                        const overrides =
                          key !== "input" && roleNode
                            ? [...new Set([...roleDefaults(n).roleFieldOverrides, key])]
                            : n.roleFieldOverrides;
                        edit({ [key]: e.target.value, roleFieldOverrides: overrides });
                      }}
                    />
                  </Field>
                ))}
          </div>
          {n.kind === "BOT_TASK" &&
            n.assignmentRoleId &&
            n.nodeTools?.includes("skill_read") &&
            result?.botId === n.botId &&
            !result.failed && (
              <fieldset className="mt-3 space-y-2 rounded-xl border p-3">
                <legend className="px-1 text-body-sm font-medium">本岗位的自训技能</legend>
                <div className="flex flex-wrap gap-2">
                  {[...new Set([...available.map((m) => m.name), ...wanted])].map((name) => {
                    const candidates = available.filter((x) => x.name === name);
                    const current = candidates.length === 1 ? candidates[0] : undefined;
                    const saved = n.methodPins?.find((s) => s.name === name);
                    const checked = wanted.includes(name);
                    return (
                      <label
                        key={name}
                        className="flex items-center gap-2 rounded-lg border px-3 py-2 text-body-sm"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={
                            !checked && (!current || n.input.length + name.length + 8 > 1500)
                          }
                          onChange={(e) => toggleMethod(name, e.target.checked)}
                        />
                        <span className="break-all">{name || "未填技能名"}</span>
                        {!current ? (
                          <span>不可用</span>
                        ) : checked && saved && saved.digest !== current.digest ? (
                          <span>有新版本</span>
                        ) : null}
                      </label>
                    );
                  })}
                  {!available.length && !wanted.length && (
                    <p className="text-caption text-muted-foreground">
                      当前 Bot 尚未为此岗位绑定自训技能。
                    </p>
                  )}
                </div>
                <p className="text-caption text-muted-foreground">
                  可多选。勾选后自动写入节点输入，取消勾选会移除对应指令。
                </p>
              </fieldset>
            )}
          {n.kind === "BOT_TASK" && workflowMethodNames(n.input).length > 0 && (
            <div className="mt-2 space-y-1 text-body-sm">
              <strong>上次保存的自训技能版本</strong>
              {workflowMethodNames(n.input).map((name) => {
                const pin = n.methodPins?.find((s) => s.name === name);
                return (
                  <div className="flex flex-wrap items-center gap-2" key={name}>
                    <span>{name}</span>
                    <code title={pin?.digest}>{pin ? pin.digest.slice(0, 12) : "待保存"}</code>
                  </div>
                );
              })}
              <p className="text-muted-foreground">
                保存将锁定当前版本。技能有更新时，旧版本将无法启动，请复核后保存并发布新修订。
              </p>
            </div>
          )}
          {n.kind === "BOT_TASK" && (
            <p className="text-body-sm text-muted-foreground">
              需要自动核对表格时，请在完成标准中单独写一行「必填列：品名、数量、单位、来源」。还可逐行写「单位一致：采购单位=报价单位」「乘积核对：金额=数量×单价」。只提交一张
              Markdown
              表格，金额按纯数字精确核对，不做舍入或单位换算。未通过会阻止下游执行。其他要求由复核人判断。
            </p>
          )}
          {d.edges
            .filter((e) => e.from === active)
            .map((edge) => {
              function patch(p: Partial<typeof edge>) {
                change({ ...d, edges: d.edges.map((e) => (e === edge ? { ...e, ...p } : e)) });
              }
              return (
                <div className="flex flex-wrap items-end gap-2 border-t pt-3" key={edge.to}>
                  <span className="self-center text-body-sm">→ {nodes.get(edge.to)?.name}</span>
                  <Field className="min-w-32 flex-1">
                    <FieldLabel htmlFor={`cond-${edge.to}`}>通过条件（空白为默认）</FieldLabel>
                    <Input
                      id={`cond-${edge.to}`}
                      maxLength={120}
                      value={edge.condition}
                      onChange={(e) => patch({ condition: e.target.value })}
                    />
                  </Field>
                  <Field className="w-28">
                    <FieldLabel htmlFor={`limit-${edge.to}`}>返工次数上限</FieldLabel>
                    <Input
                      id={`limit-${edge.to}`}
                      type="number"
                      min={0}
                      max={100}
                      value={edge.maxReturns}
                      onChange={(e) =>
                        patch({
                          maxReturns: Math.min(
                            100,
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          ),
                        })
                      }
                    />
                  </Field>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="移除连线"
                    onClick={() => change({ ...d, edges: d.edges.filter((e) => e !== edge) })}
                  >
                    <Unlink />
                  </Button>
                </div>
              );
            })}
        </section>
      )}
    </div>
  );
}
