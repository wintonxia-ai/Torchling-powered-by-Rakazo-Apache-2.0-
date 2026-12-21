import { HarnessCenterPage } from "../../../stage-a/runtime/HarnessCenterPage";
import { NativeBindingSlot } from "../../../stage-a/runtime/NativeBindingSlot";
import { NativeDirectory } from "../../../stage-a/runtime/NativeDirectory";

export function DevicesPage({ uid }: { uid: string }) {
  return <HarnessCenterPage key={uid} uid={uid} />;
}
export function SingleBotHarnessBindingCard({ botId, uid }: { botId: string; uid?: string }) {
  return (
    <NativeDirectory key={botId} uid={uid}>
      <NativeBindingSlot botId={botId} />
    </NativeDirectory>
  );
}
export function Bindings({ botId, uid }: { uid: string; spaceId: string; botId: string }) {
  return <SingleBotHarnessBindingCard uid={uid} botId={botId} />;
}
