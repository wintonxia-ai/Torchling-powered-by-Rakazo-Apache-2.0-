import { Button, Input, Textarea, toast } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { useSpaceRpc } from "../../lib/query/space-rpc";

export function SkillCreateForm({
  canCreate,
  onClose,
  onCreated,
}: {
  canCreate: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const rpc = useSpaceRpc();
  const fieldId = useId();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!canCreate || busy) return;
    if (!name.trim() || !description.trim()) {
      setError("请填写技能名称和用途。");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await rpc.agentSkills.create({
        name: name.trim(),
        description: description.trim(),
        body: body.trim() || undefined,
      });
      toast.success("已新建技能");
      onCreated();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "新建技能失败，请重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="mx-auto flex w-full max-w-2xl flex-col gap-3 p-4"
      data-testid="skill-create-form"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-heading3 font-medium">新建技能</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
          返回技能目录
        </Button>
      </div>
      {!canCreate && (
        <p className="text-body-sm text-muted-foreground">
          当前账号不能新建技能，请联系企业管理员。
        </p>
      )}
      <label className="space-y-1 text-body-sm" htmlFor={`${fieldId}-name`}>
        技能名称
        <Input
          id={`${fieldId}-name`}
          aria-label="技能名称"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="space-y-1 text-body-sm" htmlFor={`${fieldId}-desc`}>
        用途说明
        <Input
          id={`${fieldId}-desc`}
          aria-label="用途说明"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <label className="space-y-1 text-body-sm" htmlFor={`${fieldId}-body`}>
        执行步骤
        <Textarea
          id={`${fieldId}-body`}
          aria-label="执行步骤"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={8}
        />
      </label>
      {error && (
        <p className="text-body-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="default"
        disabled={!canCreate || busy}
        onClick={() => void save()}
      >
        保存技能
      </Button>
    </div>
  );
}
