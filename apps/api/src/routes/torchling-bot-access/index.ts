/**
 * T52 project Bot access. Two integration points are exported, and nothing else mounts itself:
 *
 * - `mountTorchlingBotAccess(app, jobPool, origin, prisma, sessionFor)` belongs beside the other
 *   `mountTorchling*` calls in `app.ts` once `yansheng/governance/torchling-bot-access.sql` is
 *   applied. It registers the project Bot projection, the two first-conversation entry points and
 *   the guarded file routes, all under `/api/v1/torchling/bot-access`.
 * - `authorizeBotFileAccess(tx, request)` is the guard `company-bot-files.ts` calls before its
 *   list, search, direct read, legacy link, configuration and shared-space branches. Pass the
 *   `Pick<Pool, "query">` transaction it already receives; a refused decision must be answered
 *   with an empty list, 403 or 404, never with file rows.
 *
 * The module never edits `app.ts`, `mount.ts`, `company-private-chat.ts` or
 * `company-bot-files.ts`, and it changes no global state.
 */

export type {
  BotAccessDb,
  BotAccessSession,
  BotFileAccessKind,
  BotFileAccessRequest,
  BotFileDecision,
  ProjectBot,
  SessionFor,
} from "./model.js";
export { BotAccessError, decideBotFileAccess, projectBotDto } from "./model.js";
export type { BotAccessRoutesDeps } from "./mount.js";
export { botAccessPath, createBotAccessRoutes, mountTorchlingBotAccess } from "./mount.js";
export type { BotAccessStore } from "./store.js";
export {
  accessibleBot,
  authorizeBotFileAccess,
  ensureMemberBotConversation,
  findProjectBot,
  listProjectBots,
  poolBotAccessStore,
} from "./store.js";
