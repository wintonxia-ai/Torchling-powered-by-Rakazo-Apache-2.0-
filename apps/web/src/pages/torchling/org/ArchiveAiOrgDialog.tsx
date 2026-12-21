import { Button, Field, FieldGroup, FieldLabel, Input, toast } from "@rakazo/ui-web";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import type { Team } from "./studio";
import { orgRequest, useStudio } from "./studio";

export function ArchiveAiOrgDialog({ team, onClose }: { team: Team; onClose: () => void }) {
  const { uid, refreshDirectory } = useStudio();
  const navigate = useNavigate();
  const [confirmName, setName] = useState("");
  const matches = confirmName === team.name.trim() && confirmName.length > 0;
  const save = useSave({
    save: () =>
      orgRequest("ai-organizations", team.space, {
        action: "archive",
        id: team.id,
        expectedRevision: team.revision,
        expectedMemberRevision: team.memberRevision,
        confirmName,
      }),
    stale: [
      ["org-studio", uid],
      ["ai-organizations", uid],
      ["torchling", "org-structure", uid],
      ["torchling", "directory", uid],
    ],
    failed: "归档未完成，请刷新后核对组织状态。",
    closesScreen: true,
    onSaved: () => {
      toast.success("已归档「" + team.name + "」");
      onClose();
      navigate("/w/org", { replace: true });
      void refreshDirectory();
    },
  });
  return (
    <TorchlingModal
      title="归档 AI 组织"
      urgent
      size="sm"
      busy={save.pending}
      onClose={onClose}
      closeOnBackdrop={false}
      footer={
        <>
          <Button variant="outline" disabled={save.pending} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="destructive"
            disabled={!matches || save.pending}
            onClick={() => save.run()}
          >
            {save.pending ? "正在归档…" : "确认归档组织"}
          </Button>
        </>
      }
    >
      <FieldGroup>
        <ul className="list-disc space-y-2 ps-5 text-body-sm">
          <li>停用内部工作流，结束尚未完成的流程任务。</li>
          <li>归档负责人及所有专属 Bot。</li>
          <li>外链私人 Bot 仅解除关联，仍可在原空间使用。</li>
          <li>保留全部历史会话、消息、工作单和审计记录。</li>
        </ul>
        <Field>
          <FieldLabel htmlFor="archive-team-name" className="wrap-anywhere">
            输入「{team.name.trim()}」以确认归档
          </FieldLabel>
          <Input
            id="archive-team-name"
            autoComplete="off"
            value={confirmName}
            disabled={save.pending}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
      </FieldGroup>
    </TorchlingModal>
  );
}
