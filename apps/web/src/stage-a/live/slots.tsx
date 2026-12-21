import type {
  DebugRecord,
  PersonalitySixDims,
  PresetNameSchema,
  Rejection,
} from "@rakazo/contracts/stage-a/dto";
import type { ComponentType, ReactNode } from "react";
import { createContext, useContext } from "react";

type Summary = {
  status: string;
  summary?: readonly string[];
  conditions: readonly string[];
  pending?: boolean;
  options?: readonly string[];
};
export type ReviewProps = { review?: Summary; issue?: Rejection };
type Action = { action: "positionDebug"; turnId: string; replyId: string };
export type DebugProps = { replyId: string; action?: Action | null };
type Preset = {
  name: (typeof PresetNameSchema.options)[number];
  dims: PersonalitySixDims;
  source: NonNullable<DebugRecord["metrics"]["active"]>["primary"];
};
export type ModeProps = {
  value: PersonalitySixDims;
  presets: readonly Preset[];
  onChange: (dims: PersonalitySixDims, source: Preset["source"] | null) => void;
  phase?: "phase1" | "M2";
};
type Binding = {
  botId: string;
  name: string;
  purpose: string;
  deviceId: string;
  bindingRevision: string;
  available: boolean;
  reason?: string;
  engine: string;
};
export type NativeCatalog = {
  bindings: ReadonlyMap<string, Binding>;
  manage: (botId: string) => void;
};
export type NativeProps = { botId: string; provider: NativeCatalog; fallback?: ReactNode };
export type Slots = {
  Provide?: ComponentType<{
    name: "ReviewSummary" | "ModeEditor" | "DebugAction";
    objectId: string;
    spaceId?: string;
    runId?: string;
    inMenu?: boolean;
  }>;
  ReviewSummary?: ComponentType<ReviewProps>;
  review?: (workId: string) => ReviewProps | undefined;
  DebugAction?: ComponentType<DebugProps>;
  debug?: (replyId: string) => Action | null | undefined;
  ModeEditor?: ComponentType<ModeProps>;
  mode?: (botId: string) => ModeProps | undefined;
  NativeBindingSlot?: ComponentType<NativeProps>;
  native?: (botId: string, space?: string) => NativeCatalog | undefined;
};
export const LiveSlots = createContext<Slots>({});
export function LiveSlot({
  name,
  objectId,
  spaceId,
  runId,
  inMenu,
}: {
  name: "ReviewSummary" | "DebugAction" | "ModeEditor" | "NativeBindingSlot";
  objectId: string;
  spaceId?: string;
  runId?: string;
  inMenu?: boolean;
}) {
  const slots = useContext(LiveSlots);
  if (slots.Provide && name !== "NativeBindingSlot" && slots[name])
    return (
      <slots.Provide
        key={JSON.stringify([name, objectId, spaceId, runId])}
        name={name}
        objectId={objectId}
        spaceId={spaceId}
        runId={runId}
        inMenu={inMenu}
      />
    );
  switch (name) {
    case "ReviewSummary": {
      const View = slots.ReviewSummary,
        props = View && slots.review?.(objectId);
      return View && props && (props.review || props.issue) ? (
        <View review={props.review} issue={props.issue} />
      ) : null;
    }
    case "DebugAction": {
      const View = slots.DebugAction,
        action = View && slots.debug?.(objectId);
      return View && action?.replyId === objectId ? (
        <View replyId={objectId} action={action} />
      ) : null;
    }
    case "ModeEditor": {
      const View = slots.ModeEditor,
        props = View && slots.mode?.(objectId);
      return View && props ? (
        <View
          value={props.value}
          presets={props.presets}
          onChange={props.onChange}
          phase={props.phase}
        />
      ) : null;
    }
    case "NativeBindingSlot": {
      const View = slots.NativeBindingSlot,
        provider = View && slots.native?.(objectId, spaceId);
      return View && provider ? <View botId={objectId} provider={provider} /> : null;
    }
  }
}
