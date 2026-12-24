import { projectPresetCatalog } from "@rakazo/core";
import {
  Button,
  buttonVariants,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
} from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import type { Blueprint, Job, Payload, Persona, Preview, Team, Template } from "./studio";
import {
  groupPath,
  publishedLibrary as library,
  previewTemplate,
  saveTemplate,
  studio,
  useLibrary,
  useRoster,
  useStudio,
} from "./studio";

const skillName = (id: string) => Reflect.get(library.skillNames, id) ?? id;
const directory = projectPresetCatalog();
const names = [...directory.roles, ...directory.packs.flatMap((pack) => pack.roles)];
export function PositionFields({ job }: { job: Job }) {
  return (
    <dl className="space-y-3 text-body-sm">
      {[
        ["岗位定位", job.positioning],
        ["核心职责", job.responsibilities.join("\n")],
        ["边界与禁区", job.boundaries.join("\n")],
        ["交付与验收标准", job.acceptanceCriteria.join("\n")],
        [
          "必备技能索引",
          `暂无已装备技能。推荐，未装备　${job.recommendedSkillIds.map(skillName).join("、")}`,
        ],
        ["负责人补充口径", job.supplement || "暂无补充"],
      ].map(([label, value]) => (
        <div key={label}>
          <dt className="font-medium">{label}</dt>
          <dd className="mt-1 whitespace-pre-wrap text-muted-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function WorkingStyle({ p }: { p: Persona }) {
  return (
    <div className="space-y-3">
      <p className="font-medium">{p.tag}</p>
      <p>{p.portrait}</p>
      <p>沟通　{p.communication}</p>
      <p>擅长　{p.strength}</p>
      <p>忌讳　{p.avoid}</p>
      <div className="overflow-auto">
        <table className="w-full whitespace-nowrap text-body-sm">
          <thead>
            <tr>
              {["工作模式", "探索", "专注", "行动", "求证", "审慎", "协作"].map((label) => (
                <th key={label} className="p-1 text-start">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(p.modes).map(([name, values]) => (
              <tr key={name} className={name === library.defaultMode ? "bg-muted" : ""}>
                <th className="p-1 text-start font-medium">{name}</th>
                {values.map((x, i) => (
                  <td className="p-1 tabular-nums" key={library.axes[i]}>
                    {x}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground">
        建议搭配　{p.recommend.map((id) => names.find((j) => j.id === id)?.name).join("、")}
        。加入组织后可另选岗位。
      </p>
    </div>
  );
}
export function NormReviewNotice({ matched }: { matched?: boolean }) {
  return matched === false ? (
    <Notice tone="warning">发布后，下一轮对话将使用本规范。自动审查尚未匹配专用规则。</Notice>
  ) : null;
}
function seatName(p: Blueprint, i: number) {
  const seat = p.seats[i]!;
  return ("displayName" in seat && seat.displayName) || p.members[i]!.position.name;
}
export function PublicTemplateDetail({
  payload: p,
  reviewRuleMatched,
}: {
  payload: Payload;
  reviewRuleMatched?: boolean;
}) {
  return (
    <div className="space-y-4 text-body-sm leading-relaxed">
      {"portrait" in p ? (
        <WorkingStyle p={p} />
      ) : "positioning" in p ? (
        <PositionFields job={p} />
      ) : "title" in p ? (
        <>
          <strong>规范草稿 · {p.category}</strong>
          <NormReviewNotice matched={reviewRuleMatched} />
          <p>{p.scope}</p>
          <p className="whitespace-pre-wrap">{p.content}</p>
        </>
      ) : (
        <>
          <p>{p.purpose}</p>
          <h3 className="font-medium">组织纲领</h3>
          <p className="whitespace-pre-wrap">{p.charter}</p>
          <h3 className="font-medium">岗位编制 · 首席 A 负责统筹</h3>
          {p.members.map(({ position, personality }, i) => (
            <details key={p.seats[i]?.key}>
              <summary className="cursor-pointer">
                {p.seats[i]?.key}　{seatName(p, i)} · {personality.name}
              </summary>
              <div className="mt-3 space-y-4">
                <PositionFields job={position} />
                <WorkingStyle p={personality} />
              </div>
            </details>
          ))}
          <h3 className="font-medium">内部交付流程</h3>
          <ol className="space-y-3">
            {p.nodes.map((n, i) => (
              <li key={n.nodeId}>
                <strong>
                  {i + 1}　{n.name} · {n.seat} 席
                </strong>
                <p>进入　{n.entry}</p>
                <p>职责　{n.duty}</p>
                <p>交接　{n.handoff}</p>
              </li>
            ))}
          </ol>
          <p className="text-muted-foreground">
            确认创建后自动激活 4 席岗位和 5
            步内部工作流，不启动业务任务。模型费用受既有额度限制，工具、云盘和外发权限需单独批准。
          </p>
        </>
      )}
    </div>
  );
}
type Result = {
  stage: string;
  bot?: string;
  id?: string;
  space?: string;
  proposalId?: string;
  leader?: string;
};
export function CreateFromLibrary({
  item,
  initialTarget,
  onClose,
}: {
  item: Template;
  initialTarget?: string;
  onClose: () => void;
}) {
  const { home, refreshDirectory, uid } = useStudio();
  const roster = useRoster(),
    catalog = useLibrary();
  const client = useQueryClient();
  const p = item.payload!;
  const teamJobs =
    catalog.data?.platform.flatMap((t) =>
      t.teamCompatible && t.payload && "positioning" in t.payload ? [t.payload] : [],
    ) ?? [];
  const teams = roster.data?.teams.filter((t) => t.edit) ?? [];
  const [destination, setDestination] = useState(initialTarget ?? "private");
  const [job, setJob] = useState("");
  const team = teams.find((t) => t.id === destination);
  const [name, rename] = useState(
    "charter" in p ? p.name : `新成员 ${String((roster.data?.bots.length ?? 0) + 1)}`,
  );
  const [mode, setMode] = useState(library.defaultMode);
  const [members, edit] = useState(
    "charter" in p
      ? p.seats.map((seat, i) => ({
          key: seat.key,
          name: `${seatName(p, i)} · ${seat.key}`,
          mode: library.defaultMode,
        }))
      : [],
  );
  const target =
    "charter" in p
      ? { type: "team", name, members }
      : {
          type: "bot",
          mode,
          name,
          team: team
            ? {
                id: team.id,
                revision: team.revision,
                memberRevision: team.memberRevision,
                position: job,
              }
            : undefined,
        };
  const space = team?.space ?? home;
  const key = JSON.stringify([space, target]);
  const [checked, check] = useState<{ key: string; id: string; token: string }>();
  const prepared = checked?.key === key ? checked : undefined;
  const change = useMutation({
    mutationFn: async () => {
      if (!prepared) {
        const response = await previewTemplate(space, item, target);
        check({ key, id: crypto.randomUUID(), token: response.previewDigest });
        return;
      }
      return saveTemplate<Result>(space, item, target, prepared.id, prepared.token);
    },
    onSuccess: async (result) => {
      if (!result) return;
      await client.invalidateQueries({ queryKey: ["org-studio", uid] });
      await refreshDirectory();
    },
  });
  const result = change.data;
  const modeOptions = Object.keys(library.families["bot-templates"][0]!.modes).map((value) => ({
    value,
    label: value,
  }));
  const enabled =
    !!name.trim() && ("charter" in p || destination === "private" || (!!team && !!job));
  return (
    <TorchlingModal
      title={item.design.name}
      onClose={onClose}
      busy={change.isPending}
      footer={
        !result && (
          <Button
            disabled={!enabled || change.isPending || !catalog.data?.writes}
            onClick={() => change.mutate()}
          >
            {prepared ? "确认创建" : "核对创建内容"}
          </Button>
        )
      }
    >
      {result ? (
        <div role="status" className="space-y-3">
          <p>
            {result.stage === "active"
              ? "AI 组织已创建并激活：4 席岗位与 5 步内部工作流已生效，可直接发起对话。"
              : result.stage === "created"
                ? "组织已创建，岗位与流程尚未激活。"
                : result.stage === "pending"
                  ? "编入提案待负责人确认，加入后请确认岗位六栏。"
                  : result.stage === "unassigned"
                    ? "创建成功 · 通用协助"
                    : "创建成功，请在 Bot 档案核对岗位。"}
          </p>
          <div className="flex flex-wrap items-center gap-4">
            {result.stage === "active" && result.leader && result.space && (
              <Link
                className={buttonVariants()}
                to={
                  "/app/" +
                  encodeURIComponent(result.leader) +
                  "?spaceId=" +
                  encodeURIComponent(result.space)
                }
                onClick={onClose}
              >
                进入负责人对话
              </Link>
            )}
            {result.stage === "created" && (
              <Button disabled={change.isPending} onClick={() => change.mutate()}>
                一键重试激活
              </Button>
            )}
            <Link className="text-link" to={groupPath(result.id ?? team?.id)} onClick={onClose}>
              {result.stage === "active" ? "查看组织" : "进入组织"}
            </Link>
          </div>
        </div>
      ) : (
        <FieldGroup>
          <PublicTemplateDetail payload={p} />
          {"portrait" in p && (
            <>
              <p>未指定专岗时提供通用协助。工作模式只设置工作习惯。</p>
              <FieldLabel>加入位置</FieldLabel>
              <OptionSelect
                aria-label="加入位置"
                value={destination}
                options={[
                  { value: "private", label: "私人空间" },
                  ...teams.map((t) => ({ value: t.id, label: t.name })),
                ]}
                onValueChange={setDestination}
              />
              {team && (
                <>
                  <FieldLabel>明确选择岗位</FieldLabel>
                  <OptionSelect
                    aria-label="明确选择岗位"
                    value={job || null}
                    options={teamJobs.map((j) => ({ value: j.id, label: j.name }))}
                    onValueChange={setJob}
                  />
                  {teamJobs
                    .filter((j) => j.id === job)
                    .map((j) => (
                      <PositionFields key={j.id} job={j} />
                    ))}
                  <p>先提议编入，再经负责人确认职责。</p>
                </>
              )}
              <FieldLabel>工作模式</FieldLabel>
              <OptionSelect
                aria-label="工作模式"
                value={mode}
                options={modeOptions}
                onValueChange={setMode}
              />
            </>
          )}
          <FieldLabel>{"charter" in p ? "组织名称" : "成员昵称"}</FieldLabel>
          <Input
            aria-label="名称"
            value={name}
            maxLength={"charter" in p ? 60 : 80}
            onChange={(e) => rename(e.target.value)}
          />
          {members.map((m, i) => (
            <div key={m.key} className="space-y-2">
              <FieldLabel>席位 {m.key} · 姓名与模式</FieldLabel>
              <Input
                aria-label={`${m.key} 席姓名`}
                maxLength={80}
                value={m.name}
                onChange={(e) =>
                  edit(members.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)))
                }
              />
              <OptionSelect
                aria-label={`${m.key} 席模式`}
                value={m.mode}
                options={modeOptions}
                onValueChange={(v) =>
                  edit(members.map((x, n) => (n === i ? { ...x, mode: v } : x)))
                }
              />
            </div>
          ))}
          {prepared && <p role="status">请核对以上内容。不会自动安装技能或扩大权限。</p>}
          {!catalog.data?.writes && <Notice tone="warning">当前为只读预览，尚未开放创建。</Notice>}
          {change.isError && <Notice tone="error">{change.error.message}</Notice>}
        </FieldGroup>
      )}
    </TorchlingModal>
  );
}
export function Configuration({ team }: { team: Team }) {
  const { uid } = useStudio();
  const catalog = useQuery({
    queryKey: [
      "org-studio",
      uid,
      team.space,
      "blueprint",
      team.id,
      team.revision,
      team.memberRevision,
      library.edition,
    ],
    queryFn: ({ signal }) =>
      studio<{ blueprint?: Template; reviewGates: boolean }>(
        team.space,
        { action: "catalogV2", team: team.id },
        signal,
      ),
    gcTime: 0,
    retry: false,
  });

  const [state, set] = useState<{ item: Template; check: Preview; target: object; id: string }>();
  const inspect = useMutation({
    mutationFn: async () => {
      const result = catalog.data;
      if (!result?.blueprint) throw Error("此组织未绑定新版蓝图，请使用现有组织治理入口。");
      const target = { type: "configure", team: team.id, enabled: result.reviewGates };
      const check = await previewTemplate(team.space, result.blueprint, target);
      set({ item: result.blueprint, check, target, id: crypto.randomUUID() });
    },
  });
  const send = useMutation({
    mutationFn: async () => {
      if (!state) throw Error("请重新核对。");
      return saveTemplate<Result>(
        team.space,
        state.item,
        state.target,
        state.id,
        state.check.previewDigest,
      );
    },
    onSuccess: () => set(undefined),
  });
  if (!catalog.data?.blueprint) return null;
  const view = state?.check.preview;
  return (
    <div className="space-y-2 text-body-sm">
      <Button
        variant="secondary"
        size="sm"
        disabled={inspect.isPending || send.isPending}
        onClick={() => {
          set(undefined);
          send.reset();
          inspect.mutate();
        }}
      >
        核对蓝图配置
      </Button>
      {view && (
        <>
          <p>
            岗位已确认 {view.count}/4　当前流程 {view.workflow} v{view.version} ·{" "}
            {view.enabled ? "已启用" : "未启用"}
          </p>
          <details>
            <summary className="cursor-pointer">核对原始编制与五步交接</summary>
            <PublicTemplateDetail payload={state.item.payload!} />
          </details>
          {view.stage === "active" ? (
            <p>五步流程已启用，仅新单采用。</p>
          ) : catalog.data.reviewGates ? (
            <Button size="sm" disabled={send.isPending} onClick={() => send.mutate()}>
              一键重试激活
            </Button>
          ) : (
            <p>当前未开放自动激活，请联系管理员核对。</p>
          )}
        </>
      )}
      {send.data && (
        <p role="status">
          {send.data.stage === "active"
            ? "4 席岗位与 5 步内部工作流已生效。"
            : "岗位与流程尚未激活，请重新核对后重试。"}
        </p>
      )}
      {(view?.stage === "active" || send.data?.stage === "active") && (
        <Link
          className="text-link"
          to={
            "/app/" +
            encodeURIComponent(team.leader) +
            "?" +
            new URLSearchParams({ spaceId: team.space })
          }
        >
          进入负责人会话
        </Link>
      )}
      {(inspect.error || send.error) && (
        <Notice tone="warning">{(inspect.error ?? send.error)?.message}</Notice>
      )}
    </div>
  );
}
