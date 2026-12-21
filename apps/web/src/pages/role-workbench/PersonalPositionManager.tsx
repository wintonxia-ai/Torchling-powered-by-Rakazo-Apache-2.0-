import { Badge, Button, Input, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Notice } from "../../components/Notice";
import { useManagement } from "./BotSkillControlPanel";

type Params = Record<string, boolean | number | string>;
type SkillRef = {
  skill: string;
  version: string;
  sourceKind?: "official" | "custom" | "trained";
  paramOverrides?: Params;
};
type Workflow = { id: string; revision: number };
const workflowKey = (v?: Workflow | null) => (v ? v.id + "/" + v.revision : "default");
function parseParameters(value: string): Params | undefined {
  try {
    const obj: unknown = JSON.parse(value || "{}");
    if (
      !obj ||
      typeof obj !== "object" ||
      Array.isArray(obj) ||
      Object.keys(obj).length > 16 ||
      Object.entries(obj).some(
        ([k, v]) =>
          !/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(k) ||
          ["constructor", "prototype"].includes(k) ||
          !(
            typeof v === "boolean" ||
            (typeof v === "number" && Number.isFinite(v)) ||
            (typeof v === "string" && v.length <= 200)
          ),
      )
    )
      return;
    return obj as Params;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return;
  }
}
type Fields = {
  name: string;
  duties: string;
  rolePrompt: string;
  defaultModelConnection: string | null;
  skillRefs: SkillRef[];
  workflowRef: Workflow | null;
};
type Position = Fields & {
  id: string;
  revision: number;
  bots: string[];
  references: { openWorks: string[]; workflows: string[]; inUseBots: string[] };
  modelAvailable: boolean;
  status: "active" | "paused";
};
const actions = {
  create: "新建私人岗位",
  update: "编辑私人岗位",
  pause: "暂停",
  resume: "恢复",
  archive: "删除并归档",
};
type Edit = { action: keyof typeof actions; original?: Position };
export function PersonalPositionManager({
  botId,
  space,
  onChanged,
}: {
  botId: string;
  space: string;
  onChanged: () => void;
}) {
  const { query, mutation } = useManagement<{
    positions: Position[];
    workflows: (Workflow & { name: string })[];
    models: { id: string; name: string }[];
    catalog: (SkillRef & { name: string })[];
  }>("personal-positions", space, botId, onChanged);
  const [form, setForm] = useState<Edit>();
  const [fields, setFields] = useState<Fields>({
    name: "",
    duties: "",
    rolePrompt: "",
    defaultModelConnection: null,
    skillRefs: [],
    workflowRef: null,
  });
  const [params, setParams] = useState<Record<string, string>>({});
  const [assign, setAssign] = useState(false);
  const { data } = query;
  if (!data) return <p role="status">{query.isError ? "无法读取私人岗位" : "读取私人岗位中…"}</p>;
  function open(action: Edit["action"], original?: Position) {
    mutation.reset();
    setAssign(false);
    setParams(
      Object.fromEntries(
        (original?.skillRefs ?? []).map((x) => [x.skill, JSON.stringify(x.paramOverrides ?? {})]),
      ),
    );
    setForm({ action, original });
    setFields({
      name: original?.name ?? "",
      duties: original?.duties ?? "",
      rolePrompt: original?.rolePrompt ?? "",
      defaultModelConnection: original?.defaultModelConnection ?? null,
      skillRefs: original?.skillRefs ?? [],
      workflowRef: original?.workflowRef ?? null,
    });
  }
  const editor = form?.action === "create" || form?.action === "update";
  const busy = mutation.isPending || query.isFetching;
  const options = [
    { value: "default", label: "使用平台默认模型" },
    ...data.models.map((m) => ({ value: m.id, label: m.name })),
  ];
  const missing = fields.skillRefs.filter(
    (r) => !data.catalog.some((x) => x.skill === r.skill && x.version === r.version),
  );
  const original = form?.original;
  const blocked = !!original && Object.values(original.references).some((xs) => xs.length);
  const invalid = fields.skillRefs.some((x) => !parseParameters(params[x.skill] ?? "{}"));
  const differences =
    original && form.action === "update"
      ? (
          [
            ["name", "名称"],
            ["duties", "职责"],
            ["rolePrompt", "提示词"],
            ["defaultModelConnection", "默认模型"],
            ["skillRefs", "技能版本和参数"],
            ["workflowRef", "工作流"],
          ] as const
        )
          .filter(([key]) => JSON.stringify(fields[key]) !== JSON.stringify(original[key]))
          .map(([, label]) => label)
      : [];
  function submit() {
    if (!form) return;
    const { original, action } = form;
    mutation.mutate(
      {
        action,
        ...(original
          ? { id: original.id, expectedRevision: original.revision }
          : assign
            ? { assignBotId: botId }
            : {}),
        ...(editor
          ? {
              ...fields,
              skillRefs: fields.skillRefs.map((x) => ({
                ...x,
                paramOverrides: parseParameters(params[x.skill] ?? "{}"),
              })),
            }
          : {}),
      },
      { onSuccess: () => setForm(undefined) },
    );
  }
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <SectionHeading>我的私人岗位</SectionHeading>
        <Button size="sm" disabled={busy} onClick={() => open("create")}>
          新建私人岗位
        </Button>
      </div>
      {!form && mutation.error && <Notice tone="error">{mutation.error.message}</Notice>}
      {data.positions.map((p) => (
        <article key={p.id} className="space-y-2 border-b pb-3">
          <strong>{p.name}</strong>{" "}
          <Badge variant="secondary">
            {p.status === "paused" ? "已暂停" : "生效中"}， V{p.revision}
          </Badge>
          <p>{p.duties}</p>
          <p className="text-body-sm text-muted-foreground">
            {p.modelAvailable
              ? options.find((x) => x.value === (p.defaultModelConnection ?? "default"))?.label
              : "模型不可用"}{" "}
            ， 技能 {p.skillRefs.length} 项， {p.bots.join("、") || "暂无任职"}
          </p>
          <details className="text-body-sm">
            <summary>岗位默认值与优先级</summary>
            <p>
              固定模型和本人选择优先，未指定时采用岗位模型。单个 Bot 参数逐项覆盖同版本岗位参数。
            </p>
            <p>
              工作流　
              {p.workflowRef
                ? (data.workflows.find((w) => workflowKey(w) === workflowKey(p.workflowRef))
                    ?.name ?? "不可用") +
                  "， V" +
                  p.workflowRef.revision
                : "未设置"}
              ，本轮选择优先
            </p>
            {p.skillRefs.map((x) => (
              <p key={x.skill} className="break-all">
                {x.skill}， {x.version.slice(0, 12)}　{JSON.stringify(x.paramOverrides ?? {})}
              </p>
            ))}
          </details>
          <div className="flex flex-wrap gap-2">
            {(["update", p.status === "active" ? "pause" : "resume", "archive"] as const).map(
              (action) => (
                <Button
                  key={action}
                  size="sm"
                  variant={action === "archive" ? "ghost" : "outline"}
                  disabled={busy}
                  onClick={() => open(action, p)}
                >
                  {actions[action]}
                </Button>
              ),
            )}
          </div>
        </article>
      ))}
      {form && (
        <ConfirmDialog
          title={actions[form.action]}
          variant={form.action === "archive" ? "destructive" : "default"}
          description={
            form.original
              ? form.original.name +
                "， V" +
                form.original.revision +
                "， " +
                (form.original.bots.join("、") || "暂无任职")
              : "仅在我的私人空间生效。"
          }
          busy={busy}
          error={mutation.error?.message}
          confirmLabel={editor ? "保存岗位" : `确认${actions[form.action]}`}
          confirmDisabled={
            (form.action === "archive" && blocked) ||
            (editor &&
              (invalid || !fields.name.trim() || !fields.duties.trim() || !!missing.length))
          }
          onConfirm={submit}
          onCancel={() => {
            mutation.reset();
            setForm(undefined);
          }}
        >
          {original && form.action === "archive" && (
            <div className="space-y-2 text-body-sm">
              <p>未结工作单　{original.references.openWorks.join("、") || "无"}</p>
              <p>引用工作流　{original.references.workflows.join("、") || "无"}</p>
              {blocked && (
                <Notice tone="warning">
                  请在岗位任职中更换 Bot 岗位，处理未结工作单并迁移工作流后再归档。
                </Notice>
              )}
            </div>
          )}
          {editor && (
            <div className="grid max-h-[60vh] gap-3 overflow-y-auto">
              {original && (
                <p className="text-body-sm text-muted-foreground" role="status">
                  {differences.length ? `将更新${differences.join("、")}` : "尚未修改"}
                </p>
              )}
              <label htmlFor="torch-ctl-3">
                岗位名称
                <Input
                  id="torch-ctl-3"
                  aria-label="岗位名称"
                  required
                  maxLength={80}
                  value={fields.name}
                  onChange={(e) => setFields({ ...fields, name: e.target.value })}
                />
              </label>
              <label htmlFor="torch-ctl-2">
                岗位职责
                <Input
                  id="torch-ctl-2"
                  aria-label="岗位职责"
                  required
                  maxLength={1500}
                  value={fields.duties}
                  onChange={(e) => setFields({ ...fields, duties: e.target.value })}
                />
              </label>
              <label>
                岗位提示词
                <textarea
                  className="w-full rounded-xl border bg-background p-2 text-body"
                  aria-label="岗位提示词"
                  maxLength={16000}
                  rows={3}
                  value={fields.rolePrompt}
                  onChange={(e) => setFields({ ...fields, rolePrompt: e.target.value })}
                />
              </label>
              <label htmlFor="torch-ctl-4">
                默认模型
                <OptionSelect
                  id="torch-ctl-4"
                  aria-label="默认模型"
                  options={options}
                  value={fields.defaultModelConnection ?? "default"}
                  onValueChange={(v) =>
                    setFields({ ...fields, defaultModelConnection: v === "default" ? null : v })
                  }
                />
              </label>
              <div className="space-y-1">
                <p>默认工作流</p>
                <OptionSelect
                  aria-label="默认工作流"
                  value={workflowKey(fields.workflowRef)}
                  options={[
                    { value: "default", label: "不覆盖工作流" },
                    ...data.workflows.map((w) => ({
                      value: workflowKey(w),
                      label: w.name + "， V" + w.revision,
                    })),
                  ]}
                  onValueChange={(value) => {
                    const w = data.workflows.find((x) => workflowKey(x) === value);
                    setFields({
                      ...fields,
                      workflowRef: w ? { id: w.id, revision: w.revision } : null,
                    });
                  }}
                />
                <p className="text-body-sm text-muted-foreground">
                  固定模型和本人选择优先，其次使用岗位设置，再使用平台默认。任务指定的工作流优先。
                </p>
              </div>
              <fieldset className="grid gap-1">
                <legend>技能版本</legend>
                {[
                  ...missing.map((x) => ({ ...x, name: `${x.skill} 已不可用，请移除` })),
                  ...data.catalog,
                ].map(({ skill, version, name, sourceKind }) => (
                  <label className="flex gap-2" key={skill + version}>
                    <input
                      type="checkbox"
                      checked={fields.skillRefs.some(
                        (x) => x.skill === skill && x.version === version,
                      )}
                      onChange={(e) =>
                        setFields({
                          ...fields,
                          skillRefs: e.target.checked
                            ? [
                                ...fields.skillRefs.filter((x) => x.skill !== skill),
                                { skill, version, sourceKind },
                              ]
                            : fields.skillRefs.filter((x) => x.skill !== skill),
                        })
                      }
                    />
                    {name}，{" "}
                    {sourceKind === "trained" ? "自训" : sourceKind === "custom" ? "自建" : "官方"}
                    ， {version.slice(0, 12)}
                  </label>
                ))}
              </fieldset>
              {fields.skillRefs.map((x) => {
                const raw = params[x.skill] ?? "{}",
                  effective = parseParameters(raw);
                return (
                  <div key={x.skill} className="space-y-1">
                    <label htmlFor={`position-param-${x.skill}`}>
                      岗位参数， {x.skill}
                      <Input
                        id={`position-param-${x.skill}`}
                        aria-label={"岗位参数 " + x.skill}
                        value={raw}
                        onChange={(e) => setParams({ ...params, [x.skill]: e.target.value })}
                      />
                    </label>
                    <p className="break-all text-body-sm">
                      {effective
                        ? "岗位生效值 " + JSON.stringify(effective)
                        : "请填写 JSON 对象，最多 16 项，值为短文本、数字或布尔值。"}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setParams({ ...params, [x.skill]: "{}" })}
                    >
                      重置岗位参数
                    </Button>
                  </div>
                );
              })}
              <p className="text-body-sm text-muted-foreground">
                同版本的 Bot 参数逐项覆盖岗位值。可在 Bot 技能列表核对最终参数。
              </p>
              {!form.original && (
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={assign}
                    onChange={(e) => setAssign(e.target.checked)}
                  />
                  同时为当前 Bot 任职
                </label>
              )}
            </div>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}
