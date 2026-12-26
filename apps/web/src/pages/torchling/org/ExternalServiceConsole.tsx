import {
  Button,
  Field,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  toast,
} from "@rakazo/ui-web";
import {
  ArrowLeftRight,
  Bot,
  CircleDot,
  Plus,
  Power,
  RadioTower,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useQueryUserId, useSave } from "../../../lib/query/query";
import { reportNavigationStatus } from "../../../shell-v3/navigation-cache";
import type { AdminAction, BotChoice, ServiceSummary, Snapshot } from "./external-services-api";
import {
  botChoiceLabel,
  enterpriseFallback,
  externalService,
  ServiceError,
  selectableBots,
} from "./external-services-api";
import type { ServiceDialog } from "./ServiceSetup";
import { ServiceInput, ServiceSetup } from "./ServiceSetup";

const status = { draft: "草稿", published: "已发布", offline: "已下线" };
function Runtime({
  snapshot,
  pending,
  send,
  open,
}: {
  snapshot: Snapshot;
  pending: boolean;
  send: (cmd: AdminAction) => void;
  open: (dialog: ServiceDialog) => void;
}) {
  const { clientId, version, edition, canaryPercent, nodes, turns, tokens, costMicros } = snapshot;
  const [percent, set] = useState(String(canaryPercent));
  const number = Number(percent);
  const valid = percent !== "" && Number.isInteger(number) && number >= 0 && number <= 100;
  const offline = snapshot.status === "offline";
  return (
    <div className="space-y-7">
      <section aria-label="脱敏运行态" className="rounded-2xl bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <SectionHeading
            as="h2"
            variant="heading"
            className="flex min-w-0 items-center gap-2 wrap-anywhere"
          >
            <RadioTower className="size-5 shrink-0 text-muted-foreground" />
            {clientId}
          </SectionHeading>
          <span
            className={
              "flex items-center gap-1.5 text-body-sm " +
              (snapshot.status === "published"
                ? "text-success"
                : offline
                  ? "text-destructive"
                  : "text-muted-foreground")
            }
          >
            <CircleDot size={14} />
            {status[snapshot.status]}
          </span>
          <span className="ms-auto text-body-sm text-muted-foreground">
            配置 v{version} · {edition === null ? "尚未发布" : `发布版 ${edition}`}
          </span>
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-5 tabular-nums sm:grid-cols-4">
          {[
            ["当前灰度", `${canaryPercent}%`],
            ["对话轮次", turns.toLocaleString("zh-CN")],
            ["Token 用量", tokens.toLocaleString("zh-CN")],
            [
              "成本（美元）",
              (costMicros / 1e6).toLocaleString("zh-CN", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 6,
              }),
            ],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-body-sm text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-heading2 font-semibold wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {offline && <Notice tone="warning">服务已整组下线，对外请求将返回 503。</Notice>}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-12">
        <section>
          <SectionHeading as="h2" variant="heading">
            服务节点 <span className="ms-1 text-body-sm text-muted-foreground">{nodes.length}</span>
          </SectionHeading>
          <ol className="mt-2 divide-y">
            {nodes.map((node, index) => (
              <li key={node.nodeId} className="flex items-center gap-3 py-4">
                <span className="text-label text-muted-foreground tabular-nums">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <p className="font-medium">{node.nodeName}</p>
                  <p className="mt-1 flex items-center gap-1.5 text-body-sm text-muted-foreground">
                    <Bot className="size-4 shrink-0" />
                    {node.botName}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => open({ action: "replace", node, snapshot })}
                >
                  <ArrowLeftRight />
                  补位替换
                </Button>
              </li>
            ))}
          </ol>
        </section>
        <section>
          <SectionHeading as="h2" variant="heading">
            灰度发布
          </SectionHeading>
          <form
            className="mt-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (valid)
                send({
                  action: "publish",
                  clientId,
                  expectedVersion: version,
                  canaryPercent: number,
                });
            }}
          >
            <Field className="gap-3">
              <div className="flex items-center justify-between gap-4">
                <FieldLabel htmlFor="external-percent">目标流量（%）</FieldLabel>
                <Input
                  className="max-w-24 text-end tabular-nums"
                  type="number"
                  required
                  min={0}
                  max={100}
                  id="external-percent"
                  disabled={pending}
                  value={percent}
                  onChange={(e) => set(e.target.value)}
                />
              </div>
              <input
                type="range"
                aria-label="调节灰度比例"
                min={0}
                max={100}
                step={1}
                value={valid ? number : canaryPercent}
                disabled={pending}
                className="w-full cursor-pointer accent-action-fill"
                onChange={(e) => set(e.target.value)}
              />
            </Field>
            <div className="mt-1 flex justify-between text-label text-muted-foreground">
              <span>0%</span>
              <span>100%</span>
            </div>
            <Button
              type="submit"
              size="lg"
              disabled={pending || !valid}
              variant="default"
              className="mt-4 w-full"
            >
              发布{valid ? ` ${number}%` : ""}
            </Button>
          </form>
          {!offline && (
            <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t pt-5">
              <div>
                <SectionHeading>紧急止损</SectionHeading>
                <p className="mt-1 text-body-sm text-muted-foreground">暂停全部节点的对外服务</p>
              </div>
              <Button
                variant="destructive-secondary"
                disabled={pending}
                onClick={() => open({ action: "offline", snapshot })}
              >
                <Power />
                整组下线
              </Button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function deniedAccess(error: unknown) {
  return (
    error instanceof ServiceError &&
    (error.status === 401 ||
      error.status === 403 ||
      error.code === "FORBIDDEN" ||
      error.code === "UNAUTHORIZED")
  );
}

function deniedStatus(error: ServiceError) {
  if (error.status === 401 || error.status === 403) return error.status;
  return error.code === "UNAUTHORIZED" ? 401 : 403;
}

function conflicted(error: unknown) {
  return (
    error instanceof ServiceError &&
    ["VERSION_CONFLICT", "EXTERNAL_DUTY_ACTIVE", "FORBIDDEN"].includes(error.code)
  );
}

export function ExternalServiceConsole({
  spaceId,
  bots,
  fallbackBots,
  people = [],
}: {
  spaceId: string;
  bots?: BotChoice[];
  fallbackBots?: BotChoice[];
  people?: { id: string; name: string }[];
}) {
  const uid = useQueryUserId();
  const fallback = fallbackBots ?? bots;
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  const requestGenRef = useRef(0);
  const [dialog, open] = useState<ServiceDialog>();
  const [clientId, setId] = useState("");
  const [snapshot, show] = useState<Snapshot>();
  const [candidates, setCandidates] = useState<BotChoice[]>([]);
  const [services, setServices] = useState<ServiceSummary[]>([]);
  const [custodians, setCustodians] = useState<Record<string, string>>({});
  const [cleared, setCleared] = useState(false);

  function wipe() {
    setCandidates([]);
    setServices([]);
    setCustodians({});
    show(undefined);
    open(undefined);
    setId("");
  }

  function rejectAccess(error: unknown) {
    if (!deniedAccess(error) || !(error instanceof ServiceError)) return false;
    wipe();
    setCleared(true);
    reportNavigationStatus(deniedStatus(error));
    return true;
  }

  async function reload(gen: number) {
    try {
      const listed = await externalService(spaceId, { action: "candidates" });
      if (gen !== requestGenRef.current) return;
      if (!("bots" in listed)) throw new ServiceError("INVALID_RESPONSE");
      setCandidates(listed.bots);
      setCleared(false);
      try {
        const catalog = await externalService(spaceId, { action: "list" });
        if (gen !== requestGenRef.current) return;
        if ("services" in catalog) setServices(catalog.services);
      } catch (error) {
        if (gen !== requestGenRef.current) return;
        if (rejectAccess(error)) return;
        setServices([]);
      }
    } catch (error) {
      if (gen !== requestGenRef.current) return;
      if (rejectAccess(error)) return;
      setCandidates(enterpriseFallback(fallbackRef.current ?? []));
      setServices([]);
      setCleared(false);
    }
  }

  async function refresh() {
    const gen = ++requestGenRef.current;
    await reload(gen);
  }

  useEffect(() => {
    const gen = ++requestGenRef.current;
    wipe();
    setCleared(false);
    void reload(gen);
    return () => {
      requestGenRef.current += 1;
    };
  }, [spaceId, uid]);

  const save = useSave({
    save: async (cmd: AdminAction) => externalService(spaceId, cmd),
    onFailed: (error, cmd) => {
      if (rejectAccess(error)) {
        /* 401/403 already wiped local state and reported navigation status. */
      } else if (
        cmd.action === "audit" ||
        (conflicted(error) &&
          cmd.action !== "authorizeProjectBot" &&
          cmd.action !== "reassignCustodian")
      ) {
        show(undefined);
        if (cmd.action === "replace" || cmd.action === "offline") open(undefined);
      } else if (conflicted(error) && (cmd.action === "replace" || cmd.action === "offline")) {
        open(undefined);
      }
      toast.error(
        error instanceof ServiceError ? error.message : "请求未完成，请重新查询以核对状态。",
      );
    },
    onSaved: (result, cmd) => {
      open(undefined);
      if (cmd.action === "authorizeProjectBot" || cmd.action === "reassignCustodian") {
        toast.success(
          cmd.action === "authorizeProjectBot"
            ? cmd.authorized
              ? "已授权该项目公共 Bot 对外发布。"
              : "已撤销该项目公共 Bot 的对外发布授权。"
            : "已重指项目公共 Bot 负责人。",
        );
        void refresh();
        return;
      }
      if ("nodes" in result) {
        show(result);
        return;
      }
      if (
        "version" in result &&
        !("clientId" in result) &&
        !("bots" in result) &&
        !("services" in result)
      ) {
        toast.success(`已保存严格任务策略 · v${result.version}`);
        return;
      }
      if (!("clientId" in result) || !("status" in result) || !("edition" in result)) return;
      const { clientId: target, status, version, edition } = result;
      setId(target);
      const latest = { clientId: target, status, version, edition };
      if (cmd.action === "create") {
        show({
          ...latest,
          canaryPercent: cmd.client.canaryPercent,
          nodes: cmd.nodes,
          turns: 0,
          tokens: 0,
          costMicros: 0,
        });
        toast.success("草稿已创建，核对节点后可灰度发布。");
        void refresh();
      } else if (snapshot) {
        const nodes =
          cmd.action === "replace"
            ? snapshot.nodes.map((node) =>
                node.botId === cmd.botId
                  ? { ...node, botId: cmd.replacementId, botName: cmd.replacementName }
                  : node,
              )
            : snapshot.nodes;
        show({
          ...snapshot,
          ...latest,
          nodes,
          canaryPercent: cmd.action === "publish" ? cmd.canaryPercent : snapshot.canaryPercent,
        });
        toast.success(
          cmd.action === "offline"
            ? "已整组下线，对外请求将返回 503。"
            : cmd.action === "replace"
              ? "已补位，原 Bot 已卸任。"
              : "灰度发布成功。",
        );
        if (cmd.action === "publish" || cmd.action === "offline") void refresh();
      }
    },
  });
  const { pending } = save;
  const enterprise = candidates.filter((bot) => bot.botScope !== "project_public");
  const project = candidates.filter((bot) => bot.botScope === "project_public");
  const pickable = selectableBots(candidates);
  return (
    <section className="mx-auto w-full max-w-5xl space-y-7 py-3 sm:py-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="me-auto text-heading2 font-semibold">对外服务发布台</h1>
        <Button variant="secondary" disabled={pending} onClick={() => open({ action: "policy" })}>
          <SlidersHorizontal />
          公共 Bot 策略
        </Button>
        <Button
          disabled={pending}
          variant={snapshot ? "secondary" : "default"}
          onClick={() => open({ action: "create" })}
        >
          <Plus />
          新建服务
        </Button>
      </header>
      {cleared && <Notice tone="error">无权访问对外服务发布台，已清除本地缓存。</Notice>}
      <section aria-label="企业公共 Bot" className="space-y-2">
        <SectionHeading as="h2" variant="heading">
          企业公共 Bot
        </SectionHeading>
        {enterprise.length ? (
          <ul className="divide-y">
            {enterprise.map((bot) => (
              <li key={bot.id} className="flex flex-wrap items-center gap-2 py-3">
                <span className="font-medium">{botChoiceLabel(bot)}</span>
                <span className="text-body-sm text-muted-foreground">全公司公共目录</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-sm text-muted-foreground">暂无企业公共 Bot。</p>
        )}
      </section>
      <section aria-label="项目公共 Bot 授权" className="space-y-3">
        <SectionHeading as="h2" variant="heading">
          项目公共 Bot 授权
        </SectionHeading>
        {project.length ? (
          <ul className="divide-y">
            {project.map((bot) => {
              const authorized = bot.externalPublishAuthorized === true;
              const version = bot.version;
              return (
                <li key={bot.id} className="space-y-3 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{bot.name}</span>
                    <span className="text-body-sm text-muted-foreground">
                      项目空间 {bot.projectSpaceName || "未命名"}
                    </span>
                    <span className="text-body-sm">
                      {authorized ? "已授权对外发布" : "未授权对外发布"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant={authorized ? "secondary" : "default"}
                      disabled={pending || version == null}
                      onClick={() =>
                        version != null &&
                        save.run({
                          action: "authorizeProjectBot",
                          botId: bot.id,
                          authorized: !authorized,
                          expectedVersion: version,
                        })
                      }
                    >
                      {authorized ? "撤销授权" : "授权对外发布"}
                    </Button>
                  </div>
                  <form
                    className="flex flex-wrap items-end gap-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const custodianUserId = (custodians[bot.id] ?? "").trim();
                      if (!custodianUserId || version == null) return;
                      save.run({
                        action: "reassignCustodian",
                        botId: bot.id,
                        custodianUserId,
                        expectedVersion: version,
                      });
                    }}
                  >
                    {!!people.length && (
                      <div className="min-w-0 flex-1">
                        <Field className="gap-1.5">
                          <FieldLabel htmlFor={`custodian-pick-${bot.id}`}>
                            按姓名选择负责人
                          </FieldLabel>
                          <OptionSelect
                            id={`custodian-pick-${bot.id}`}
                            value={
                              people.some((person) => person.id === custodians[bot.id])
                                ? (custodians[bot.id] ?? "")
                                : ""
                            }
                            options={[
                              { value: "", label: "手动填写" },
                              ...people.map((person) => ({
                                value: person.id,
                                label: person.name,
                              })),
                            ]}
                            onValueChange={(value) =>
                              setCustodians((now) => ({ ...now, [bot.id]: value }))
                            }
                          />
                        </Field>
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <ServiceInput
                        name={`custodian-${bot.id}`}
                        label="新负责人用户 ID"
                        required={false}
                        value={custodians[bot.id] ?? ""}
                        onChange={(event) =>
                          setCustodians((now) => ({ ...now, [bot.id]: event.target.value }))
                        }
                      />
                    </div>
                    <Button type="submit" variant="secondary" disabled={pending || version == null}>
                      重指负责人
                    </Button>
                  </form>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-body-sm text-muted-foreground">暂无项目专属公共 Bot。</p>
        )}
      </section>
      {!!services.length && (
        <section aria-label="已建对外服务" className="space-y-2">
          <SectionHeading as="h2" variant="heading">
            已建对外服务
          </SectionHeading>
          <ul className="divide-y">
            {services.map((item) => (
              <li key={item.clientId} className="flex flex-wrap items-center gap-3 py-3">
                <span className="min-w-0 flex-1 wrap-anywhere font-medium">
                  {item.name || item.clientId}
                </span>
                <span className="text-body-sm text-muted-foreground">{status[item.status]}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => {
                    setId(item.clientId);
                    save.run({ action: "audit", clientId: item.clientId });
                  }}
                >
                  查看运行态
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form
        className="flex items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.run({ action: "audit", clientId: clientId.trim() });
        }}
      >
        <div className="min-w-0 flex-1">
          <ServiceInput
            name="lookup"
            label="客户端 ID"
            placeholder="输入已知客户端 ID，查看运行态与脱敏用量"
            disabled={pending}
            value={clientId}
            onChange={(e) => {
              setId(e.target.value);
              show(undefined);
            }}
          />
        </div>
        <Button type="submit" variant="secondary" disabled={pending || !clientId.trim()}>
          <Search />
          查询审计
        </Button>
      </form>
      {snapshot && (
        <Runtime
          key={`${snapshot.clientId}:${snapshot.version}`}
          snapshot={snapshot}
          pending={pending}
          send={save.run}
          open={open}
        />
      )}
      {dialog && (
        <ServiceSetup
          dialog={dialog}
          close={() => open(undefined)}
          bots={pickable}
          pending={pending}
          send={save.run}
        />
      )}
    </section>
  );
}
