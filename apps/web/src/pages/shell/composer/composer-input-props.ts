import type { AgentSkillCatalogEntry, ThreadMessage } from "@rakazo/contracts";
import type { ComposerMention, SlashActionId } from "@rakazo/core";
import type { RefObject } from "react";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import type { PendingAttachment } from "../chat/chat-shared";
import type { QuoteActions } from "./composer-quotes";
import type { ArmedQuote } from "./use-composer-actions";

export type ComposerInputProps = {
  activeName?: string;
  running: boolean;
  disabled?: boolean;
  pendingAttachments: PendingAttachment[];
  attachmentNotice: string | null;
  sendError: string | null;
  imageConfirmation?: boolean;
  onDraftEdited?: () => void;
  onOpenModels: () => void;
  onOpenConnections: () => void;
  runError: string | null;
  runErrorId: string | null;
  onRunErrorPresented: (runId: string) => void;
  onDismissError: () => void;
  /** Present while the failed reply on screen can run again. */
  onRetryRun?: () => void;
  sending: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onAttachmentPick: (files: FileList | readonly File[] | null) => boolean;
  onRemoveAttachment: (attachment: PendingAttachment) => void;
  onSend: (
    text: string,
    mentions: ComposerMention[],
    clientNonce: string,
    imageHandling?: "file",
  ) => Promise<boolean>;
  onStop: () => Promise<void>;
  phoneCallsEnabled?: boolean;
  /** Hold-to-talk falls back to the voice provider's transcription; undefined while unknown. */
  dictationTranscribe?: boolean;
  /** Shown as a disabled tooltip when voice input is unavailable in enterprise mode. */
  talkUnavailableReason?: string;
  artifactTarget: ArtifactTarget;
  replyTarget?: ThreadMessage | null;
  replyQuotes?: readonly ArmedQuote[];
  quoteActions?: QuoteActions;
  replyTargetName?: string;
  onClearReply?: () => void;
  mentionTargets?: ComposerMention[];
  /** Opens the workbench mail picker instead of inserting a mention chip. */
  onMailMention?: () => void;
  agentSkills?: AgentSkillCatalogEntry[];
  onSlashOpen?: () => void;
  onSlashAction?: (action: SlashActionId) => void;
  draftKey: string;
  enterToSend: boolean;
  /** The bot's color, as your messages to it wear it; the send button matches them. */
  sendColors?: { background: string; foreground: string };
};
