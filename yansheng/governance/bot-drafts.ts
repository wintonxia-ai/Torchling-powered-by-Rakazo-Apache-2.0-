import { createRequire } from "node:module";
import type * as Drafts from "@rakazo/db/torchling-bot-drafts";

// The standalone checks run outside a workspace package. Resolve the public
// subpath from its own manifest, as for the existing pg and Playwright clients.
const fromDb = createRequire(new URL("../../packages/db/package.json", import.meta.url));
const drafts: typeof Drafts = fromDb("@rakazo/db/torchling-bot-drafts");

export type { ChatInvocation, DraftInput } from "@rakazo/db/torchling-bot-drafts";
export const {
  accessDraftDownload,
  chatDraftService,
  consumeDraft,
  draftPolicy,
  enqueueDraft,
  nativeTaskAccess,
  prepareChatDispatch,
} = drafts;
