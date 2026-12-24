import { Button, FieldGroup, FieldLabel, Input, OptionSelect, Textarea } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { authClient } from "../../../lib/auth/auth";
import type { PendingPost } from "../../../stage-a/access/public-post";
import { applyPublic, emptyPost, PublicFields } from "../../../stage-a/access/public-post";
import {
  cleanNormTitle,
  DEFAULT_NORM_SCOPE,
  nextNormVersion,
  usedNormVersions,
} from "./norm-display";
import { CreateFromLibrary, NormReviewNotice, PositionFields } from "./PublicTemplateDetail";
import type { Design, Instance, Publication, Team, Template } from "./studio";
import {
  botPath,
  groupPath,
  orgRequest,
  previewTemplate,
  saveTemplate,
  studio,
  useLegacyCatalog,
  useLibrary,
  useRoster,
  useStudio,
} from "./studio";

export function publisherLabel(
  uid: string,
  user?: { id: string; name?: string | null; email?: string | null },
) {
  return user?.id === uid ? user.name?.trim() || user.email?.trim() || uid : uid;
}
export function templateSource(t: Template) {
  return {
    kind: t.kind,
    id: t.id,
    revision: t.revision,
  };
}
type Source = ReturnType<typeof templateSource>;
type Position = { revision: number; roles: string[] };
type Appointments = {
  subjects: { id: string; name?: string; positionId: string | null; version: number }[];
  positions: { id: string; name: string }[];
};
type Result = { message: string; href?: string; label?: string };

export function Seats({
  value,
  change,
  options,
}: {
  value: Design["members"];
  change: (value: Design["members"]) => void;
  options: { id: string; design: { name: string } }[];
}) {
  return (
    <div className="space-y-2">
      <FieldLabel>成员编制　首位为协调负责人</FieldLabel>
      {value.map((seat, i) => (
        <div className="flex flex-wrap gap-2" key={String(i) + seat.template}>
          <Input
            className="min-w-28 flex-1"
            aria-label={`成员名称 ${i + 1}`}
            value={seat.name}
            maxLength={80}
            onChange={(e) =>
              change(value.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))
            }
          />
          <OptionSelect
            aria-label={`成员模板 ${i + 1}`}
            className="w-44"
            value={seat.template}
            options={options.map((o) => ({ value: o.id, label: o.design.name }))}
            onValueChange={(template) =>
              change(value.map((r, j) => (j === i ? { ...r, template } : r)))
            }
          />
          <Button
            size="sm"
            variant="ghost"
            disabled={value.length <= 2}
            onClick={() => change(value.filter((_, j) => i !== j))}
          >
            移除
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        disabled={value.length >= 16}
        onClick={() => change([...value, { name: "新成员", template: options[0]?.id ?? "" }])}
      >
        添加成员
      </Button>
    </div>
  );
}
export const verbs = {
  norms: "发布为现行规范",
  "bot-templates": "快速添加 Bot",
  "role-templates": "根据模板设岗",
  "ai-org-templates": "创建 AI 组织",
};

async function requestAppointment(
  space: string,
  subjectId: string | null,
  item: Design,
  duties: string,
  requestId: string,
  appointment?: Appointments,
  position?: string,
  templateRef?: Source,
): Promise<Result> {
  const subject = appointment?.subjects.find((s) => s.id === subjectId);
  if (
    !subject ||
    !appointment?.positions.some((p) => p.id === position) ||
    !position ||
    position === subject.positionId
  )
    throw Error("请选择正式治理目录中可任命的新岗位。");
  await orgRequest("governance/appointments", space, {
    action: "request",
    templateRef,
    operation: subject.positionId ? "change" : "appoint",
    target: subject.id,
    baseVersion: subject.version,
    position,
    reason: templateRef
      ? `${item.name}　模板 ${templateRef.id} v${templateRef.revision}，按完整版本申请任命。`
      : `${item.name}　${duties}`,
    validUntil: Math.floor(Date.now() / 1000) + 7 * 86400,
    id: requestId,
  });
  return {
    message: "任命申请已提交，审批通过后生效。",
    href: `/w/org/appointments?spaceId=${encodeURIComponent(space)}`,
    label: "查看申请",
  };
}

export async function assign(
  instance: Instance,
  team: Team | undefined,
  item: Design,
  duties: string,
  requestId: string,
  appointment?: Appointments,
  position?: string,
  templateRef?: Source,
): Promise<Result> {
  const { space, id } = instance;
  if (!instance.edit || instance.pending) throw Error("请选择有管理权限且已编入组织的 Bot。");
  if (instance.kind === "public" || instance.kind === "project") {
    return requestAppointment(
      space,
      instance.subject,
      item,
      duties,
      requestId,
      appointment,
      position,
      templateRef,
    );
  }
  if (["ROLE-009", "ROLE-010"].includes(item.base))
    throw Error("该岗位须选择公共代表岗 Bot 并提交治理审批。");
  if (instance.kind === "team") {
    if (!team?.edit) throw Error("需要该组织负责人的授权。");
    await orgRequest("ai-organizations", space, {
      action: "proposeMember",
      templateRef,
      id: team.id,
      revision: team.revision,
      memberRevision: team.memberRevision,
      change: {
        op: "assign",
        bot: id,
        positionRevision: instance.positionRevision,
        roles: [...new Set([...instance.roles, item.base])],
        duties,
      },
    });
    return {
      message: "变更提案已提交，请在负责人会话确认。",
      href: `/app/${encodeURIComponent(team.leader)}?${new URLSearchParams({ spaceId: space })}`,
      label: "进入负责人会话",
    };
  }
  const existing = await orgRequest<Position>(`positions?bot=${encodeURIComponent(id)}`, space);
  const custom =
    duties !== item.body || !item.base.startsWith("ROLE-")
      ? {
          name: `${item.name.slice(0, 60)}　${instance.name.slice(0, 15)}`,
          duties,
          rolePrompt: item.notes,
        }
      : undefined;
  const roles = [
    ...new Set([
      ...existing.roles,
      ...(instance.main ? ["ROLE-001"] : []),
      ...(custom ? [] : [item.base]),
    ]),
  ];
  await orgRequest("positions", space, {
    action: "assign",
    templateRef,
    custom,
    bot: id,
    roles,
    revision: existing.revision,
  });
  return {
    message: "岗位已生效。",
    href: `${botPath(id)}?panel=positions`,
    label: "查看岗位与规范",
  };
}

type Props = { item: Template; initialTarget?: string; initialBot?: string; onClose: () => void };
export function ApplyTemplate(props: Props) {
  const payload = props.item.payload;
  if (payload && "charter" in payload && props.item.family === "ai-org-templates") {
    return (
      <TorchlingModal
        open
        title={props.item.design.name + " · 蓝图预览"}
        onClose={props.onClose}
        footer={<Button onClick={props.onClose}>关闭预览</Button>}
      >
        <div className="space-y-4">
          <Notice tone="warning">
            当前环境仅支持预览。岗位和工作流须一次核准并同时生效，暂不创建组织。
          </Notice>
          <p>{payload.charter}</p>
          <ol className="space-y-3">
            {payload.nodes.map((n, i) => (
              <li key={n.nodeId}>
                <strong>
                  {i + 1}　{n.name} ·{" "}
                  {payload.members[payload.seats.findIndex((s) => s.key === n.seat)]?.position.name}
                </strong>
                <p>{n.duty}</p>
                <p className="text-muted-foreground">{n.handoff}</p>
              </li>
            ))}
          </ol>
        </div>
      </TorchlingModal>
    );
  }
  if (props.item.payload && ["bot-templates", "ai-org-templates"].includes(props.item.family))
    return <CreateFromLibrary {...props} />;
  return <LegacyOrGoverned {...props} />;
}
function LegacyOrGoverned({
  item,
  initialTarget,
  initialBot,
  onClose,
}: {
  item: Template;
  initialTarget?: string;
  initialBot?: string;
  onClose: () => void;
}) {
  const { uid, home, catalog, admin, refreshDirectory } = useStudio();
  const { data: session } = authClient.useSession();
  const library = useLibrary(),
    roster = useRoster();
  const client = useQueryClient(),
    navigate = useNavigate();
  const [target, setTarget] = useState(initialTarget ?? "private");
  const [bot, choose] = useState(initialBot);
  const [position, choosePosition] = useState("");
  const [design, set] = useState(item.design);
  const [version, setVersion] = useState("");
  const [choice, setChoice] = useState(item.id);
  const [ref, setRef] = useState<Source | undefined>(templateSource(item));
  const family = item.family;
  const job =
    family === "role-templates" && item.payload && "positioning" in item.payload
      ? item.payload
      : undefined;
  const [supplement, changeSupplement] = useState(job?.supplement ?? "");
  const storageKey = JSON.stringify(["public-post", uid, home, item.id]);
  const [post, setPost] = useState(emptyPost);
  const [postReceipt, setPostReceipt] = useState<PendingPost | undefined>(() => {
    const stored = sessionStorage.getItem(storageKey);
    if (!stored || family !== "bot-templates") return;
    const parsed = JSON.parse(stored);
    if (typeof parsed?.bot === "string" && typeof parsed?.key === "string")
      return { bot: parsed.bot, key: parsed.key };
  });
  const bots =
    roster.data?.bots.filter((b) => b.edit && !b.pending && !(b.kind === "team" && b.main)) ?? [];
  const selectionKey = (b: Instance) => (b.linked ? `linked/${b.team}/${b.id}` : b.id);
  const selected =
    bots.find((b) => selectionKey(b) === bot) ?? (bot === undefined && !job ? bots[0] : undefined);
  const teams = roster.data?.teams.filter((t) => t.edit) ?? [];
  const team = teams.find((t) => t.id === target);
  const historical = useLegacyCatalog(
    !item.payload && item.kind === "enterprise" && family === "ai-org-templates",
  );
  const botOptions =
    (historical.data?.platform ?? library.data?.platform)?.filter(
      (t) =>
        t.family === "bot-templates" &&
        !t.payload &&
        item.design.members.some((m) => m.template === t.id),
    ) ?? [];
  const needsPosition = !!job && !!selected && ["private", "team"].includes(selected.kind);
  const roleTarget = {
    type: "position",
    bot: selected?.id,
    revision: selected?.positionRevision,
    supplement,
  };
  const positionCheck = useQuery({
    queryKey: ["org-studio", uid, selected?.space, item.digest, roleTarget],
    enabled: needsPosition && !!library.data?.writes,
    retry: false,
    gcTime: 0,
    queryFn: () => previewTemplate(selected!.space, item, roleTarget),
  });
  const current = useQuery({
    queryKey: ["org-studio", uid, home, "latest"],
    enabled: family === "norms",
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      orgRequest<{
        publication: Publication | null;
        history?: Pick<Publication, "version">[];
      }>("enterprise-standards?manage=1", home, undefined, signal),
  });
  const directory = useQuery({
    queryKey: ["org-studio", uid, catalog, "appointment-directory"],
    enabled: family === "role-templates" && !!catalog,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      orgRequest<Appointments>("governance/appointments", catalog ?? "", undefined, signal),
  });
  const unassigned = catalog
    ? (directory.data?.subjects.filter((s) => !bots.some((b) => b.subject === s.id)) ?? [])
    : [];
  const nominee = unassigned.find((s) => `gov/${s.id}` === bot);
  const appointments = useQuery({
    queryKey: ["org-studio", uid, selected?.space, selected?.id, "appointments"],
    enabled:
      family === "role-templates" && (selected?.kind === "public" || selected?.kind === "project"),
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      orgRequest<Appointments>("governance/appointments", selected?.space ?? "", undefined, signal),
  });
  const intent = useRef<{ key: string; id: string }>(undefined);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const save = useMutation({
    mutationFn: async (): Promise<Result> => {
      const key = JSON.stringify([
        uid,
        home,
        design,
        target,
        nominee?.id ?? (selected ? selectionKey(selected) : null),
        position,
        version,
        supplement,
        positionCheck.data?.previewDigest,
      ]);
      if (intent.current?.key !== key) intent.current = { key, id: crypto.randomUUID() };
      const requestId = intent.current.id;
      if (family === "norms") {
        if (!admin || !library.data?.editable || !current.data) throw Error("未能核实现行版本。");
        const baseRevision = current.data.publication?.revision ?? 0;
        await orgRequest("enterprise-standards", home, {
          baseRevision,
          templateRef: ref,
          version: version.trim(),
          title: cleanNormTitle(design.name),
          scope: design.notes.trim() || DEFAULT_NORM_SCOPE,
          content: design.body,
        });
        return {
          message: "已发布为现行企业规范。",
          href: "/w/org/norms",
          label: "返回企业规范",
        };
      }
      if (family === "role-templates") {
        if (nominee && catalog)
          return requestAppointment(
            catalog,
            nominee.id,
            design,
            design.body,
            requestId,
            directory.data,
            position,
            ref,
          );
        if (!selected) throw Error("请先选择独立 Bot。");
        if (needsPosition) {
          if (!positionCheck.data) throw Error("请先核对岗位差异。");
          const outcome = await saveTemplate<{ stage: string; leader?: string }>(
            selected.space,
            item,
            roleTarget,
            requestId,
            positionCheck.data.previewDigest,
          );
          return outcome.leader
            ? {
                message: "岗位提案已提交，请在负责人会话确认。",
                href:
                  "/app/" +
                  encodeURIComponent(outcome.leader) +
                  "?" +
                  new URLSearchParams({ spaceId: selected.space }),
                label: "核对提案",
              }
            : { message: "私人岗位已生效。", href: botPath(selected.id), label: "查看成员" };
        }
        return assign(
          selected,
          teams.find((t) => t.id === selected.team),
          item.id.startsWith("ROLE-") ? item.design : { ...item.design, body: "" },
          design.body,
          requestId,
          appointments.data,
          position,
          ref,
        );
      }
      if (family === "ai-org-templates") {
        if (design.body.length + design.notes.length + 2 > 4000)
          throw Error("组织纲领与交付要求合计不得超过 4000 字。");
        const result = await orgRequest<{ id: string }>("ai-organizations", home, {
          action: "create",
          requestId,
          kind: "custom",
          templateRef: ref,
          name: design.name,
          charter: [design.body, design.notes].filter(Boolean).join("\n\n"),
          members: design.members,
        });
        return {
          message: "已创建组织、独立空间及成员。",
          href: groupPath(result.id),
          label: "进入新组织",
        };
      }
      if (target !== "private" && target !== "public" && !team) throw Error("目标组织已不可用。");
      const create = () =>
        studio<{ bot: string }>(team?.space ?? home, {
          action: "create",
          requestId,
          name: design.name,

          template: choice === "direct" && !team ? null : design.base,
          templateRef:
            choice === "direct" && team
              ? templateSource(botOptions.find((t) => t.id === design.base) ?? item)
              : ref,
          instructions: [design.body, design.notes ? `建议技能：${design.notes}` : ""]
            .filter(Boolean)
            .join("\n\n"),
          team: team
            ? { id: team.id, revision: team.revision, memberRevision: team.memberRevision }
            : undefined,
        });

      if (target === "public") {
        const created = await applyPublic(home, post, requestId, create, postReceipt, (p) => {
          if (p) sessionStorage.setItem(storageKey, JSON.stringify(p));
          else sessionStorage.removeItem(storageKey);
          setPostReceipt(p);
        });
        return {
          message: "申请已提交，审批通过后公共岗位生效。",
          href: botPath(created),
          label: "配置私人实例",
        };
      }
      const result = await create();
      return team
        ? {
            message: "已创建独立 Bot，编入提案待负责人确认。",
            href:
              "/app/" +
              encodeURIComponent(team.leader) +
              "?" +
              new URLSearchParams({ spaceId: team.space }),
            label: "进入负责人会话",
          }
        : { message: "已创建独立 Bot。", href: botPath(result.bot), label: "配置新 Bot" };
    },
    onSuccess: async (result) => {
      await Promise.all([
        refreshDirectory(),
        client.invalidateQueries({ queryKey: ["org-studio", uid] }),
        client.invalidateQueries({ queryKey: ["ai-organizations", uid] }),
        client.invalidateQueries({ queryKey: ["torchling", "org-structure", uid] }),
      ]);
      if (
        live.current &&
        result.href &&
        (family === "ai-org-templates" || (family === "bot-templates" && target === "private"))
      )
        navigate(result.href);
    },
  });
  function patch(data: Partial<Design>) {
    set((old) => ({ ...old, ...data }));
  }
  const latest = current.data?.publication;
  useEffect(() => {
    if (family !== "norms" || version || !current.data) return;
    setVersion(
      nextNormVersion(
        latest?.version,
        usedNormVersions(latest?.version, current.data.history ?? []),
      ),
    );
  }, [current.data, family, latest?.version, version]);
  return (
    <TorchlingModal
      title={verbs[family]}
      busy={save.isPending}
      onClose={() => {
        live.current = false;
        onClose();
      }}
      footer={
        !save.data ? (
          <>
            <Button
              variant="outline"
              disabled={save.isPending}
              onClick={() => {
                live.current = false;
                onClose();
              }}
            >
              取消
            </Button>
            <Button
              disabled={
                save.isPending ||
                !design.name.trim() ||
                !design.body.trim() ||
                // Publishing a standard reads a template; it never writes to the library.
                (family === "norms"
                  ? !admin || !library.data?.editable || !current.data || !version.trim()
                  : !!item.payload && !library.data?.writes) ||
                (needsPosition && !positionCheck.data)
              }
              onClick={() => save.mutate()}
            >
              {save.isPending
                ? "正在提交…"
                : family === "norms"
                  ? "确认发布"
                  : family === "role-templates"
                    ? nominee || selected?.kind === "public" || selected?.kind === "project"
                      ? "提交任命申请"
                      : selected?.kind === "team"
                        ? "提交设岗提案"
                        : "确认设岗"
                    : family === "ai-org-templates"
                      ? "确认创建组织"
                      : target === "public"
                        ? postReceipt
                          ? "确认并重试申请"
                          : "确认公开内容并申请"
                        : team
                          ? "创建并提议编入"
                          : "确认添加 Bot"}
            </Button>
          </>
        ) : null
      }
    >
      {save.data ? (
        <div className="space-y-4" role="status">
          <p>{save.data.message}</p>
          {save.data.href && (
            <Link className="text-link" to={save.data.href}>
              {save.data.label}
            </Link>
          )}
        </div>
      ) : (
        <FieldGroup>
          {family === "norms" ? (
            <>
              <strong>{cleanNormTitle(design.name)}</strong>
              <NormReviewNotice matched={item.reviewRuleMatched} />
              <p>{design.notes.trim() || DEFAULT_NORM_SCOPE}</p>
              <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-muted p-4 text-body-sm">
                {design.body}
              </div>
              <p>
                发布人　{publisherLabel(uid, session?.user)} · 当前版本 {latest?.version ?? "无"}
              </p>
              {latest && (
                <details>
                  <summary>对照现行范围与正文</summary>
                  <p>{latest.scope}</p>
                  <p className="whitespace-pre-wrap">{latest.content}</p>
                </details>
              )}
              <FieldLabel>发布版本号</FieldLabel>
              <Input
                aria-label="发布版本号"
                placeholder={`V${(latest?.revision ?? 0) + 1}`}
                value={version}
                required
                maxLength={64}
                onChange={(e) => setVersion(e.target.value)}
              />
              <p>
                {latest?.enabled
                  ? `确认替换现行规范 ${latest.version}？`
                  : "确认将此版本设为现行规范？"}
              </p>
              {current.isError && <Notice tone="error">{current.error.message}</Notice>}
            </>
          ) : family === "role-templates" ? (
            <>
              <FieldLabel>独立 Bot</FieldLabel>
              <OptionSelect
                aria-label="独立 Bot"
                value={nominee ? `gov/${nominee.id}` : selected ? selectionKey(selected) : null}
                options={[
                  ...bots.map((b) => ({
                    value: selectionKey(b),
                    label:
                      b.name +
                      "　" +
                      (teams.find((t) => t.id === b.team)?.name ??
                        (b.kind === "project" ? "项目" : b.kind === "public" ? "公共" : "私人")),
                  })),
                  ...unassigned.map((s) => ({
                    value: `gov/${s.id}`,
                    label: `${s.name}　公共任命目录`,
                  })),
                ]}
                onValueChange={(v) => {
                  choose(v);
                  choosePosition("");
                }}
              />
              {(nominee || selected?.kind === "public" || selected?.kind === "project") && (
                <>
                  <FieldLabel>正式任命岗位</FieldLabel>
                  <OptionSelect
                    aria-label="正式任命岗位"
                    value={position || null}
                    options={((nominee ? directory : appointments).data?.positions ?? []).map(
                      (p) => ({
                        value: p.id,
                        label: p.name,
                      }),
                    )}
                    onValueChange={choosePosition}
                  />
                  <p className="text-body-sm text-muted-foreground">
                    任命申请有效期为 7 天，须经独立审批后生效。
                  </p>
                  {selected &&
                    !appointments.isLoading &&
                    !appointments.data?.subjects.some((s) => s.id === selected.subject) && (
                      <Notice tone="error">
                        此 Bot 暂无有效的任命身份，请先在企业治理中登记。
                      </Notice>
                    )}
                </>
              )}
              {job ? (
                <>
                  <PositionFields job={job} />
                  {needsPosition && (
                    <>
                      <FieldLabel>本次负责人补充口径</FieldLabel>
                      <Textarea
                        aria-label="补充口径"
                        value={supplement}
                        maxLength={2000}
                        onChange={(e) => changeSupplement(e.target.value)}
                      />
                      {positionCheck.data?.preview.diff?.map((d) => (
                        <details key={d.label}>
                          <summary>
                            {d.label} · {d.before === d.after ? "保持" : "变更"}
                          </summary>
                          <p className="whitespace-pre-wrap">
                            原　{d.before || "空"}
                            {"\n"}新　{d.after || "空"}
                          </p>
                        </details>
                      ))}
                      {positionCheck.error && (
                        <Notice tone="error">{positionCheck.error.message}</Notice>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <FieldLabel>{design.name}　职责微调</FieldLabel>
                  <Textarea
                    aria-label="职责微调"
                    value={design.body}
                    maxLength={1500}
                    rows={7}
                    onChange={(e) => patch({ body: e.target.value })}
                  />
                  <p className="text-body-sm text-muted-foreground">{design.notes}</p>
                </>
              )}
            </>
          ) : (
            <>
              {family === "bot-templates" && (
                <>
                  <FieldLabel>目标归属</FieldLabel>
                  <OptionSelect
                    aria-label="目标归属"
                    value={target}
                    options={[
                      { value: "private", label: "我的私人空间" },
                      ...teams.map((t) => ({ value: t.id, label: t.name })),
                      { value: "public", label: "申请公共服务" },
                    ]}
                    onValueChange={setTarget}
                  />
                  <FieldLabel>创建方式</FieldLabel>
                  <OptionSelect
                    aria-label="创建方式"
                    value={choice}
                    options={[
                      { value: "direct", label: "直接新建独立 Bot" },
                      ...[
                        ...(library.data?.items.filter(
                          (t) => t.family === family && !t.archived && !t.payload,
                        ) ?? []),
                        ...botOptions,
                      ].map((t) => ({ value: t.id, label: t.design.name })),
                    ]}
                    onValueChange={(id) => {
                      const chosen = [...(library.data?.items ?? []), ...botOptions].find(
                        (t) => t.id === id,
                      );
                      setChoice(id);
                      setRef(chosen ? templateSource(chosen) : undefined);
                      set(
                        chosen?.design ?? {
                          ...design,
                          name: "",
                          body: "",
                          notes: "",
                          base: "",
                        },
                      );
                    }}
                  />
                </>
              )}
              {choice !== "direct" && !team && (
                <p>未指定专岗时提供通用协助。公共岗位须另行审批。</p>
              )}
              {choice === "direct" && team && (
                <>
                  <FieldLabel>组织初始岗位</FieldLabel>
                  <OptionSelect
                    aria-label="组织初始岗位"
                    value={design.base}
                    options={botOptions.map((t) => ({ value: t.id, label: t.design.name }))}
                    onValueChange={(base) => patch({ base })}
                  />
                </>
              )}
              <FieldLabel>{family === "ai-org-templates" ? "组织名称" : "Bot 名称"}</FieldLabel>
              <Input
                aria-label="实例名称"
                maxLength={family === "ai-org-templates" ? 60 : 80}
                value={design.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
              <FieldLabel>{family === "ai-org-templates" ? "组织纲领" : "基础人设"}</FieldLabel>
              <Textarea
                aria-label="实例正文"
                rows={5}
                value={design.body}
                maxLength={family === "ai-org-templates" ? 4000 : 16000}
                onChange={(e) => patch({ body: e.target.value })}
              />
              {family === "ai-org-templates" && (
                <Seats
                  value={design.members}
                  change={(members) => patch({ members })}
                  options={botOptions}
                />
              )}
            </>
          )}
          {family === "bot-templates" && target === "public" && (
            <>
              {postReceipt && (
                <Notice tone="error">
                  私人 Bot 已创建。重试只会为原实例 {postReceipt.bot}{" "}
                  提交申请，不会修改或重建私人实例。回执键 {postReceipt.key}
                </Notice>
              )}
              <PublicFields value={post} change={setPost} />
            </>
          )}
          {save.isError && <Notice tone="error">{save.error.message}</Notice>}
        </FieldGroup>
      )}
    </TorchlingModal>
  );
}
