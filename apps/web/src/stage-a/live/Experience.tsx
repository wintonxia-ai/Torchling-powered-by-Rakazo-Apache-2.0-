import { Button } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { createContext, useContext } from "react";
import { SpaLink } from "../../components/SpaLink";
export const DocumentMentionAction = createContext<ReactNode>(null);
export function MentionHelp({ loading, empty }: { loading: boolean; empty: boolean }) {
  const documentAction = useContext(DocumentMentionAction);
  return (
    <>
      {documentAction ?? (
        <p className="px-2 py-1.5 text-caption font-medium text-muted-foreground">
          仅可提及当前空间的成员和文件
        </p>
      )}
      {empty && !documentAction && (
        <p role="status" className="p-2 text-body-sm">
          {loading
            ? "正在查找…"
            : "没有匹配项。请联系空间负责人添加成员，或请有上传权限的同事添加文件。"}
        </p>
      )}
    </>
  );
}
export function ConnectorState({ connected, added }: { connected: boolean; added: boolean }) {
  return (
    <span className="block text-body-sm text-muted-foreground">
      {connected ? "已连接" : added ? "已添加，待登录。请联系管理员确认登录方式。" : "待添加"}
    </span>
  );
}
const roleNames = new Map(
  Object.entries({
    personal_assistant: "私人助手",
    project_manager: "项目经理",
    product_manager: "产品经理",
    research_analyst: "研究分析师",
    document_specialist: "文档专员",
    secretary: "秘书",
    task_owner: "任务负责人",
    executor: "执行人",
    acceptor: "验收人",
    workflow_coordinator: "流程协调员",
    organization_manager: "组织负责人",
    business_owner: "业务负责人",
    designer: "设计师",
    tester: "测试人员",
    software_engineer: "软件工程师",
    developer: "开发人员",
    technical_lead: "技术负责人",
    qa_engineer: "质量工程师",
    "openhands-engineer": "OpenHands 工程师",
  }),
);
export function SkillGuide({
  allowed,
  installed,
  roles,
  example,
}: {
  allowed: boolean;
  installed: boolean;
  roles: readonly string[];
  example?: { input: string; expected: readonly string[] };
}) {
  return (
    <>
      <p className="mt-2 font-medium">
        {allowed
          ? installed
            ? "已在工作台启用"
            : "企业已准用，请核对岗位配置"
          : "此版本未准用，请联系企业管理员审核"}
      </p>
      <p>
        适用岗位　{roles.map((role) => roleNames.get(role) ?? role).join("、") || "请核对岗位配置"}
      </p>
      <p>示例输入　{example?.input || "请参阅包文件中的说明"}</p>
      <p>预期输出　{example?.expected[0] || "请参阅包文件中的说明"}</p>
    </>
  );
}
export function ArchiveGroup({ onArchive }: { onArchive: () => void }) {
  return (
    <details className="mb-4 rounded-xl border p-2">
      <summary>归档管理</summary>
      <p className="my-2 text-body-sm">归档将停用这个 Bot，历史记录保留。</p>
      <Button variant="outline" onClick={onArchive}>
        删除（归档）
      </Button>
    </details>
  );
}
export function SaveStatus({ feedback }: { feedback: string }) {
  return (
    <span role="status" className="me-auto text-body-sm">
      {feedback}
    </span>
  );
}
export function SpaceUnavailable({ selected }: { selected: boolean }) {
  return (
    <div role="status" className="m-auto text-body-sm text-muted-foreground">
      {selected ? "当前无法访问此空间。" : "暂无可用空间。"}
      <SpaLink className="text-link" to="/w/space/workspaces">
        查看我的空间与成员
      </SpaLink>{" "}
      或联系空间负责人。
    </div>
  );
}
