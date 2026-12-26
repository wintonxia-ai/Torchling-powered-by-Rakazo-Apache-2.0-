import { isDeepStrictEqual } from "node:util";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Scope } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import {
  enterpriseFundsAvailable,
  managedDesktop,
  resolveManagedDesktopComputer,
} from "@rakazo/db";
import { enterpriseComputerChoice } from "../../models/model-roles.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { isRunTainted } from "../../runs/assembly/run-context.js";
import {
  builtinAgentTools,
  computerModeToolDefinition,
} from "../../tools/builtin.tool-definition.js";

const media = new Set(["generate_image", "generate_video"]);
const desktopGui = new Set([
  "computer_observe",
  "computer_act",
  "browser_navigate",
  "browser_snapshot",
  "browser_act",
  "open_path",
  "launch_app",
  "request_takeover",
]);
const desktopMain = new Set([
  "shell",
  "list_files",
  "read_file",
  "write_file",
  "attach_file",
  "request_secret",
  "list_secrets",
]);
export const MANAGED_DESKTOP_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "computer_observe",
  "browser_snapshot",
  "list_files",
  "read_file",
  "list_secrets",
  "request_takeover",
]);
export const MANAGED_DESKTOP_ACTION_TOOLS: ReadonlySet<string> = new Set([
  "computer_act",
  "browser_navigate",
  "browser_act",
  "shell",
  "write_file",
  "attach_file",
  "open_path",
  "launch_app",
  "request_secret",
]);
export const MANAGED_DESKTOP_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...desktopGui,
  ...desktopMain,
]);

const WEDRIVE_READ_RE =
  /(?:微盘|空间微盘|空间文档|企业微盘|文档中心|共享空间|项目空间|项目文档|合同|报价|文档|附件|文件列表|查文件|读文件|公式|汇总|分页|第\s*\d+\s*[页行]|space_list|space_read|attachment_read|\.(?:docx|xlsx|pptx|pdf|torchdoc|tldoc|md|csv|txt)\b)/iu;
const DOCUMENT_FILENAME_RE =
  /\b[a-z0-9._-]+\.(?:pdf|xlsx|xls|docx|doc|pptx|ppt|csv|tsv|txt|md|markdown|json|yaml|yml|torchdoc|tldoc)\b/giu;
const NEGATED_DESKTOP_CLAUSE_RE =
  /(?:不要|别|勿|无需|不用|不需要|禁止|严禁|免于|不必)[^，。；！？\n]{0,16}(?:云电脑|云端桌面|托管桌面|桌面端|桌面|浏览器|终端|命令行|打开网页|进电脑|shell)/giu;
const DESKTOP_INTENT_RE =
  /(?:云电脑|云端桌面|托管桌面|打开桌面|操作桌面|桌面端|桌面应用|浏览器|打开网页|访问网页|打开网站|访问网站|爬网站|爬取|抓取网页|网页登录|自动登录|登录页|登录网站|登录门户|登录系统|fill_secret|fill_code|接管|takeover|终端|命令行|执行命令|运行命令|运行脚本|执行脚本|截屏|截图|点击页面|点击按钮|操作页面|https?:\/\/|(?:打开|访问|查看|进入|登录|浏览|检查|爬|抓取)[^，。；！？\n]{0,16}\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\b|\bshell\b|\bterminal\b|\bbrowser\b|\bdesktop\b|computer_observe|computer_act|sandbox)/iu;

/**
 * True only when the user affirmatively asks to operate the cloud computer,
 * desktop, browser, terminal, or live web pages (ignoring negated clauses such
 * as "不要唤醒云电脑" and plain document filenames such as "report.pdf" or "pricing.xlsx").
 */
export function hasExplicitDesktopWakeIntent(prompt: string): boolean {
  const text = prompt.trim();
  if (!text) return false;
  const affirmative = text
    .replace(NEGATED_DESKTOP_CLAUSE_RE, " ")
    .replace(DOCUMENT_FILENAME_RE, " ");
  return DESKTOP_INTENT_RE.test(affirmative);
}

/**
 * True when the user prompt solely asks to inspect WeDrive / space documents
 * without requesting cloud desktop, browser, terminal, or login automation.
 * Used to avoid waking a dormant managed desktop on pure WeDrive reads.
 */
export function isPureWeDriveReadRequest(prompt: string): boolean {
  const text = prompt.trim();
  if (!text) return false;
  return WEDRIVE_READ_RE.test(text) && !hasExplicitDesktopWakeIntent(text);
}

type Tool = AgentRunRequest["tools"][number];

// Only the authenticated run assembler has this context. Connector tools, RPC
// inputs and a saved checkpoint cannot opt themselves into an enterprise seat.
export function paidTurn(ctx: RunContext, request: AgentRunRequest) {
  const { run, bot, thread } = ctx;
  if (
    !run ||
    !thread ||
    !bot ||
    run.trigger !== "user" ||
    run.delegatedFromRunId ||
    !ctx.source.ownerStartedRun ||
    thread.groupId ||
    thread.externalConversationId ||
    thread.helperBotId ||
    bot.userId !== run.userId ||
    thread.userId !== run.userId ||
    thread.botId !== run.botId ||
    thread.id !== run.threadId ||
    thread.spaceId !== run.spaceId
  )
    return;
  return async (scope: Scope, pool: Pool) => {
    if (
      scope.channel !== "native" ||
      scope.userId !== run.userId ||
      scope.botId !== run.botId ||
      scope.spaceId !== run.spaceId ||
      scope.threadId !== run.threadId
    )
      return;
    const prisma = ctx.deps.prisma;
    const available = request.tools.filter(
      (t) =>
        !t.route &&
        (media.has(t.name) || MANAGED_DESKTOP_TOOL_NAMES.has(t.name)) &&
        builtinAgentTools.some(
          (def) => def.name === t.name && isDeepStrictEqual(t.inputSchema, def.inputSchema),
        ),
    );
    const model = request.computerModel;
    const desktop = async () => {
      if (
        model?.billing !== "organization" ||
        !model.acceptsImages ||
        !model.connectionId?.startsWith("organization:computer:") ||
        !(await managedDesktop(prisma, run, run.botId))?.enabled
      )
        return false;
      const choice = await enterpriseComputerChoice(prisma, run);
      return (
        choice?.role === "computer" &&
        choice.supportsImages &&
        choice.provider === model.provider &&
        choice.modelId === model.id &&
        choice.credentialId === model.connectionId
      );
    };
    const desktopEnabled = await desktop();
    const effectiveComputer =
      desktopEnabled && ctx.computer.stored.state !== "running"
        ? await resolveManagedDesktopComputer(prisma, run, run.botId, ctx.computer.stored)
        : ctx.computer.stored;
    const desktopRunning =
      desktopEnabled && (effectiveComputer?.state ?? ctx.computer.stored.state) === "running";
    // When the managed desktop is dormant (stopped/suspended), require explicit
    // affirmative desktop/browser/terminal/web intent before mounting any
    // container-waking tools (enter_computer_mode or desktopMain shell/file tools).
    // This guarantees reading WeDrive/project docs or general chat never wakes it.
    const suppressDormantDesktop =
      desktopEnabled && !desktopRunning && !hasExplicitDesktopWakeIntent(request.prompt);
    const computer = desktopEnabled && !suppressDormantDesktop ? model : undefined;
    const offered = available.filter((t) =>
      media.has(t.name)
        ? Boolean(
            t.name === "generate_image" ? ctx.providers.media.image : ctx.providers.media.video,
          )
        : !!computer,
    );
    if (!offered.length && !computer) return;
    const spent = () => ctx.state.tainted === true;
    const homeAuthorized = async () => {
      if (!(await enterpriseFundsAvailable(scope.orgId, pool))) return false;
      const [home] = await prisma.$queryRaw<
        { ok: boolean }[]
      >`SELECT TRUE AS ok FROM torchling_governance.personal_workspaces h
     JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
     WHERE h.org=${scope.orgId} AND h.space=${scope.spaceId} AND h.uid=${scope.userId} AND b.id=${scope.botId}
     AND b."archivedAt" IS NULL AND b."spawnKey" IS NULL AND b."parentBotId" IS NULL
     AND NOT EXISTS(SELECT FROM public.space_members p WHERE p."spaceId"=h.space AND p."userId"<>h.uid)`;
      return home?.ok === true && (!computer || (await desktop()));
    };
    const current = async (toolName?: string) => {
      if (!(await homeAuthorized())) return false;
      if (toolName && MANAGED_DESKTOP_TOOL_NAMES.has(toolName)) return !!computer;
      if (toolName && media.has(toolName)) return !(await isRunTainted(ctx));
      if (computer && !offered.some((t) => media.has(t.name))) return true;
      return computer ? true : !(await isRunTainted(ctx));
    };
    const initialTainted = await isRunTainted(ctx);
    const initialHome = await homeAuthorized();
    if (!initialHome) return;
    const main = offered.filter((t) =>
      media.has(t.name) ? !initialTainted : desktopMain.has(t.name),
    );
    const gui = offered.filter((t) => desktopGui.has(t.name));
    if (!main.length && !computer) return;
    const enter = computerModeToolDefinition(true);
    const leave = computerModeToolDefinition(false);
    let viewing = false;
    return {
      main,
      gui,
      enter,
      leave,
      computer,
      desktopRunning,
      current,
      spent,
      withdrawn: (name: string) => spent() && media.has(name),
      accepts: (tool: Tool) => main.includes(tool) || (tool === enter && !!computer),
      permits: (name: string) =>
        main.some((t) => t.name === name) || (viewing && gui.some((t) => t.name === name)),
      target: () => (viewing ? computer : undefined),
      async switchModel(provider: string, id: string, active?: boolean) {
        const next = active ? computer : request.model;
        if (
          !computer ||
          !next ||
          active === undefined ||
          active === viewing ||
          provider !== next.provider ||
          id !== next.id ||
          (active && !(await homeAuthorized()))
        )
          throw Error("托管电脑授权已变化");
        viewing = active;
      },
    };
  };
}
export type PaidTurn = NonNullable<ReturnType<typeof paidTurn>>;
export type PaidTools = NonNullable<Awaited<ReturnType<PaidTurn>>>;
