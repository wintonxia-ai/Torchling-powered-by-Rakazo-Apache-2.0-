import { toast } from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { QuickForm } from "../../pages/torchling/tasks/QuickForm";
import { useKeepAliveActive } from "../KeepAliveHost";

export function WorkbenchCreateTask({
  spaceId,
  leadBotId,
  open,
  onClose,
}: {
  spaceId: string;
  leadBotId?: string;
  open: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const slotActive = useKeepAliveActive();
  useEffect(() => {
    if (!slotActive && open) onClose();
  }, [slotActive, open, onClose]);
  if (!open || !spaceId) return null;
  return (
    <QuickForm
      key={spaceId}
      spaceId={spaceId}
      candidate={leadBotId}
      close={onClose}
      onCreated={() => {
        toast.success("任务已创建");
        void client.invalidateQueries({ queryKey: ["torchling", "insights"] });
        void client.invalidateQueries({ queryKey: ["torchling", "work"] });
        void client.invalidateQueries({ queryKey: ["torchling", "shortcuts"] });
        void client.invalidateQueries({ queryKey: ["torchling", "work-overview"] });
        onClose();
      }}
    />
  );
}
