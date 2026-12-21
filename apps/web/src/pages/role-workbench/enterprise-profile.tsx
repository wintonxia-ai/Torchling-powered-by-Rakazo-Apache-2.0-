import { Badge, Button, Card, Field, FieldLabel, SectionHeading, Textarea } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Notice } from "../../components/Notice";
import { useWorkspace } from "../../shell-v3/workspace-context";
import { CompanyWorkspacesPage } from "../auth/CompanyWorkspacesPage";
import { BotEnterpriseStandard } from "../settings/EnterpriseStandardsSettings";
import { PassportSlot } from "../torchling/torchlink/slots";
import { BotSkillControlPanel, ManagementError, useManagement } from "./BotSkillControlPanel";
import { CardFields } from "./instance-card";
import { tabs } from "./role-workbench-panel";

interface PublicProfile {
  name: string;
  description: string;
  instructions: string;
  baseline: string;
  brief: string;
  history: { id: string; createdAt: string; instructions: string }[];
  notes?: Record<string, { content: string; revision: number }>;
  routines: number;
  apps: number;
  memory: number;
  bound: boolean;
}
type ProfileProps = { botId: string; initial?: (typeof tabs)[number]["id"] };
export function EnterpriseProfile({ botId, initial }: ProfileProps) {
  const { data } = useWorkspace();
  const [params] = useSearchParams();
  const bot = data.publicBots.find((b) => b.id === botId);
  const post = data.posts?.find((p) => p.id === botId && (data.admin || p.applicant === data.uid));
  const manage = !!post && params.get("managePost") === "1";
  const link =
    "/w/org/ai-orgs/bots/" +
    encodeURIComponent(botId) +
    "?" +
    new URLSearchParams({ publicBot: botId, ...(manage ? {} : { managePost: "1" }) });
  const catalog = data.spaces.find((s) => s.kind === "shared" && s.manager);
  return (
    <div className="min-w-0 flex-1 space-y-5 overflow-auto p-5">
      <header className="flex flex-wrap items-center gap-3">
        <Link className="text-link" to="/w/org">
          返回企业组织
        </Link>
        <SectionHeading variant="heading">{bot?.name ?? "企业 Bot"}</SectionHeading>
        <Badge variant="outline">公共代表岗</Badge>
        {post && (
          <Link className="ms-auto text-link" to={link}>
            {manage
              ? "返回公开档案"
              : post.applicant === data.uid
                ? "管理岗位与服务范围"
                : "办理公共岗位"}
          </Link>
        )}
      </header>
      {manage ? (
        <Card className="gap-3 p-5">
          <SectionHeading variant="title">公共岗位办理</SectionHeading>
          <CompanyWorkspacesPage embedded managedPost={botId} key={botId} />
          {data.admin && (
            <Link className="text-link" to="/w/manage/collaboration">
              查看协作审批
            </Link>
          )}
        </Card>
      ) : bot && data.admin && catalog ? (
        <PublicEditor
          key={`${bot.id}:${initial ?? ""}`}
          botId={bot.id}
          space={catalog.id}
          initial={initial}
        />
      ) : (
        <Card className="p-5">
          {post
            ? "岗位负责人可管理职责、执行步骤和服务对象。任命变更需协作审批。"
            : bot
              ? "仅可查看公开档案。岗位任命由协作审批确认。"
              : "当前账号无权查看此 Bot。"}
          {bot?.summary}
        </Card>
      )}
    </div>
  );
}
function PublicEditor({ botId, space, initial }: ProfileProps & { space: string }) {
  const { data, refreshDirectory } = useWorkspace();
  const post = data.posts?.find(
    (row) => row.id === botId && (data.admin || row.applicant === data.uid),
  );
  const { query, mutation } = useManagement<PublicProfile>(
    "positions/enterprise",
    space,
    botId,
    () => void refreshDirectory(),
  );
  const [tab, setTab] = useState(initial ?? "persona");
  const item = query.data;
  if (query.isError) {
    const status = query.error instanceof ManagementError ? query.error.status : undefined;
    if (status === 403) return <Notice tone="error">当前账号无权管理此企业 Bot。</Notice>;
    return (
      <Notice tone="error">
        {status === 409 ? "企业档案发生并发冲突，请重新读取。" : "企业档案读取失败，请稍后重试。"}
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          重新读取
        </Button>
      </Notice>
    );
  }
  if (!item) return <p>正在读取企业档案…</p>;
  const pending = query.isFetching || mutation.isPending;
  function submit(patch: object) {
    if (!pending && item) mutation.mutate({ botId, baseline: item.baseline, ...patch });
  }
  return (
    <div className="flex min-w-0 flex-col gap-5 md:flex-row">
      <nav aria-label="岗位工作台导航" className="flex gap-1 overflow-auto md:w-52 md:flex-col">
        {tabs.map(({ id, title, icon: Icon }) => (
          <Button
            variant={tab === id ? "secondary" : "ghost"}
            aria-pressed={tab === id}
            className="shrink-0 justify-start"
            key={id}
            onClick={() => {
              setTab(id);
              mutation.reset();
            }}
          >
            <Icon />
            {title}
          </Button>
        ))}
      </nav>
      <Card className="min-w-0 flex-1 gap-4 p-5" key={item.baseline}>
        <SectionHeading variant="title">{tabs.find((row) => row.id === tab)?.title}</SectionHeading>
        {tab === "persona" && <Persona item={item} submit={submit} pending={pending} />}
        {tab === "positions" && (
          <>
            <p>{item.brief || "公共代表岗"}</p>
            <Link className="text-link" to="/w/org/appointments">
              申请岗位变更
            </Link>
            <Link className="text-link" to="/w/manage/collaboration">
              协作审批
            </Link>
            <BotEnterpriseStandard spaceId={space} />
          </>
        )}
        {tab === "skills" && <BotSkillControlPanel space={space} botId={botId} />}
        {tab === "card" && (
          <CardFields
            name={item.name}
            description={item.description}
            pending={pending}
            submit={(value) => submit({ action: "card", ...value })}
          />
        )}
        {tab === "card" && (
          <PassportSlot
            uid={data.uid}
            botId={botId}
            spaceId={space}
            canEdit={data.admin && !!item}
          />
        )}
        {tab === "workflow" && <p>当前启用 {item.routines} 个定时工作流。</p>}
        {tab === "apps" && <p>单独授权的应用共 {item.apps} 个。账号凭据由连接所有人管理。</p>}
        {tab === "memory" && <p>当前实例有 {item.memory} 份记忆文档。成员的私人记忆不共享。</p>}
        {tab === "computer" && (
          <p>
            {item.bound ? "已绑定本机 Orca" : "尚未绑定电脑"}。仅实例所有人可为自己的 Bot 配对设备。
          </p>
        )}
        {(tab === "workflow" || tab === "memory") && (
          <ServiceNote key={tab} section={tab} item={item} pending={pending} submit={submit} />
        )}
        {["apps", "computer"].includes(tab) && (
          <>
            <p className="text-body-sm text-muted-foreground">
              {tab === "apps"
                ? "公共岗位的应用变更需核对岗位授权。"
                : "公共岗位不开放个人电脑配对。需要调整服务范围时请由负责人办理。"}
            </p>
            <div className="flex flex-wrap gap-4">
              {post && (
                <Link
                  className="text-link"
                  to={
                    "/w/org/ai-orgs/bots/" +
                    encodeURIComponent(botId) +
                    "?" +
                    new URLSearchParams({ publicBot: botId, managePost: "1" })
                  }
                >
                  查看本岗负责人及办理权限
                </Link>
              )}
              <Link
                className="text-link"
                to={`/w/org/appointments?${new URLSearchParams({ space })}`}
              >
                申请岗位变更
              </Link>
            </div>
          </>
        )}
        {mutation.isError && <Notice tone="error">{mutation.error.message}</Notice>}
        {mutation.isSuccess && <Notice tone="success">已保存</Notice>}
      </Card>
    </div>
  );
}
function Persona({
  item,
  pending,
  submit,
}: {
  item: PublicProfile;
  pending: boolean;
  submit: (patch: object) => void;
}) {
  const [text, setText] = useState(item.instructions);
  const id = useId();
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>长期指令、语气和习惯</FieldLabel>
        <Textarea
          id={id}
          className="min-h-48"
          maxLength={20000}
          value={text}
          disabled={pending}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <Button
        className="self-start"
        disabled={pending || text === item.instructions}
        onClick={() => submit({ action: "persona", instructions: text })}
      >
        保存人设
      </Button>
      {item.history.map((entry) => (
        <details key={entry.id}>
          <summary className="cursor-pointer">
            历史版本　{new Date(entry.createdAt).toLocaleString("zh-CN")}
          </summary>
          <p className="my-2 whitespace-pre-wrap break-words">{entry.instructions || "空白指令"}</p>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => submit({ action: "restore", version: entry.id })}
          >
            恢复此版本
          </Button>
        </details>
      ))}
    </>
  );
}

function ServiceNote({
  section,
  item,
  pending,
  submit,
}: {
  section: "workflow" | "memory";
  item: PublicProfile;
  pending: boolean;
  submit: (value: object) => void;
}) {
  const id = useId();
  const note = item.notes?.[`service/${section}.md`];
  const [content, set] = useState(note?.content ?? "");
  return (
    <Field>
      <FieldLabel htmlFor={id}>
        {section === "workflow" ? "服务工作流操作指引" : "公共协作记忆"}
      </FieldLabel>
      <Textarea
        id={id}
        rows={7}
        maxLength={6000}
        value={content}
        onChange={(e) => set(e.currentTarget.value)}
      />
      <p className="text-body-sm text-muted-foreground">
        保存到此服务 Bot 的专属文档。
        {section === "workflow" ? "自动执行仍需通过岗位配置审批。" : "仅记录获准公开的交接内容。"}
      </p>
      <Button
        disabled={pending || !content.trim() || content === note?.content}
        onClick={() =>
          submit({ action: "serviceNote", section, content, revision: note?.revision ?? 0 })
        }
      >
        保存服务文档
      </Button>
    </Field>
  );
}
