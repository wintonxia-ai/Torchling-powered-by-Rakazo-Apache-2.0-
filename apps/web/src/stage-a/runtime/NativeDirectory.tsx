import { Button } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { controls } from "./AgentConfigPanel";
import { DirectoryNotice, DirectoryStatus } from "./HarnessCenterPage";
import { useHarnessCenter } from "./harness-api";
import { NativeBindingProvider } from "./NativeBindingSlot";

export function NativeDirectory({ uid, children }: { uid?: string; children: ReactNode }) {
  const center = useHarnessCenter(uid);
  if (!center.data) return <DirectoryStatus center={center} />;
  return (
    <NativeBindingProvider
      key={JSON.stringify([center.uid, center.home, center.writable])}
      value={{ center }}
    >
      <div data-harness-entry="single" className={controls + " min-w-0 space-y-3 text-body-sm"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>当前绑定</strong>
          <Button variant="outline" disabled={center.busy} onClick={center.refresh}>
            刷新目录
          </Button>
        </div>
        <DirectoryNotice center={center} data={center.data} />
        {children}
      </div>
    </NativeBindingProvider>
  );
}
