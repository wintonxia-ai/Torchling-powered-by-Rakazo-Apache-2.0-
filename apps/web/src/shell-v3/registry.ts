import {
  CalendarDays,
  File,
  LayoutGrid,
  List,
  Mail,
  MessageSquare,
  Settings,
  Star,
  Users,
} from "lucide-react";

export const navigation = [
  ["messages", "消息", MessageSquare],
  ["workbench", "工作台", LayoutGrid],
  ["tasks", "任务", List],
  ["calendar", "日程", CalendarDays],
  ["mail", "邮件", Mail],
  ["org", "组织", Users],
  ["space", "空间", File],
  ["capability", "能力", Star],
  ["manage", "管理", Settings],
] as const;
export type Section = (typeof navigation)[number][0];
export const management = [
  ["permissions", "智能权限"],
  ["members", "成员管理"],
  ["usage", "用量"],
  ["debug", "上下文调试"],
  ["collaboration", "协作审批"],
  ["external-services", "对外服务发布台"],
] as const;
export const templateTabs = [
  ["bot-templates", "Bot 模板"],
  ["role-templates", "岗位模板"],
  ["ai-org-templates", "AI 组织模板"],
] as const;
export const auxiliary = [["norms", "企业规范"], ...templateTabs] as const;
export const orgTabs = [
  ["", "企业组织"],
  ["ai-orgs", "AI 组织"],
  auxiliary[0],
  [templateTabs[0][0], "模板库"],
] as const;
export const capabilities = [
  ["skills", "技能中心"],
  ["apps", "应用中心"],
  ["harness", "连接电脑与选择本地工具"],
] as const;
export const tasks = [
  ["list", "任务"],
  ["goals", "目标管理"],
  ["workflows", "工作流"],
  ["meetings", "决议与评审"],
] as const;
export const files = [
  ["all", "全部文件"],
  ["mine", "我创建的"],
] as const;

const legacyPanels = [
  ["skills", "capability/skills"],
  ["integrations", "capability/apps"],
  ["workflows", "tasks/workflows"],
  ["role-workbench", "org/roles"],
  ["role-library", "org/role-templates"],
  ["enterprise-rules", "org/norms"],
  ["templates", "org/bot-templates"],
  ["ai-organizations", "org/team-templates"],
  ["collaboration", "manage/collaboration"],
] as const;

export function retiredSpaceTarget(pathname: string) {
  if (/^\/(?:w|torchling)\/space\/(?:drive|google-?drive|gdrive)\/*$/i.test(pathname))
    return "/w/space/board";
  if (/^\/(?:w|torchling)\/spaces(?:\/.*)?$/i.test(pathname)) return "/w/space/all";
  return undefined;
}

export function legacyWorkspaceTarget(pathname: string, params: URLSearchParams) {
  switch (pathname.replace(/\/$/, "")) {
    case "/admin":
    case "/admin/defaults":
    case "/admin/access":
    case "/admin/plugins":
      return "/w/manage/permissions";
    case "/app":
      if (
        ["plans", "import", "settings"].some((key) => params.has(key)) ||
        legacyPanels.some(([key]) => params.has(key))
      )
        return;
      return "/w/workbench";
    case "/app/board":
      return "/w/space/board";
    case "/app/artifacts":
      return "/w/space/artifacts";
  }
}

export function skillsRedirect(pathname: string) {
  return /^\/w\/skills\/?$/.test(pathname) ? "/w/capability/skills" : undefined;
}

export function workspaceRoute(pathname: string, params: URLSearchParams) {
  const retired = retiredSpaceTarget(pathname);
  if (retired === "/w/space/board") return "space/board";
  if (retired === "/w/space/all") return "space/all";
  if (/^\/(?:w|torchling)\/drive(?:\/|$)/i.test(pathname)) return "space/drive";
  if (/^\/(?:w|torchling)\/docs(?:\/|$)/i.test(pathname)) return "space/docs";
  const parts = pathname.replace(/\/+$/, "").split("/");
  const [, base, leaf, part, id] = parts;
  if (
    (base === "app" && part === "chats" && id) ||
    (base === "w" && leaf === "workbench" && parts[4] === "chats" && parts[5])
  )
    return "workbench";
  if (base === "w" && leaf === "live-meetings" && part && !id) return "live-meetings/" + part;
  if (base === "w" && leaf === "schedule" && !part) return "calendar";
  if (base === "w" && leaf === "settings") return `settings/${part ?? "general"}`;
  if (skillsRedirect(pathname)) return "capability/skills";
  if (base === "w" && leaf === "org" && part === "templates" && !id) return "org/bot-templates";
  if (base === "admin") return `manage/${leaf === "torchling" ? "collaboration" : "permissions"}`;
  if (base === "governance") return leaf === "workspaces" ? "space/workspaces" : `org/${leaf}`;
  if (base === "app") {
    if (leaf === "public") return "messages";
    if (leaf === "artifacts") return "space/all";
    if (leaf === "board") return "tasks/goals";
    if (leaf === "c" || leaf === "x") return "messages";
  }
  if (base === "app" || leaf === "workbench") {
    const setting = params.get("settings");
    if (setting === "bot-debug") return "manage/debug";
    if (setting === "usage") return "manage/usage";
    if (setting === "enterprise-standards") return "org/norms";
    const panel = legacyPanels.find(([key]) => params.has(key));
    if (panel) return panel[1];
    return "workbench";
  }
  if (leaf === "capability" && params.has("harness")) return "capability/harness";
  if (leaf === "manage" && (part === "project-admins" || part === "workspaces"))
    return "manage/collaboration";
  return navigation.some(([key]) => key === leaf)
    ? [leaf, part, id].filter(Boolean).join("/")
    : "messages";
}
export function botConversation(bot: string, projectId?: string) {
  const params = new URLSearchParams({ bot });
  if (projectId) params.set("spaceId", projectId);
  return `/w/messages?${params}`;
}

export function visibleManagement(admin: boolean, debug: boolean) {
  return management.filter(([id]) => (id === "debug" ? debug : admin));
}
