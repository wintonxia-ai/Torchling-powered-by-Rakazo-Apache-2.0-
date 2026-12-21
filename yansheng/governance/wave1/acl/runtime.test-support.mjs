import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// Resolve only public exports from the integration workspace's declared dependencies.
// Load all five as ESM so the adapters and the tests share the same DB tenant context.
const require = createRequire(
  new URL("../../../../packages/testkit/package.json", import.meta.url),
);

export const {
  bindTaskRole,
  companyChatModel,
  createDb,
  effectiveTaskRoles,
  queueSkillPractice,
  registerBotSkill,
  runAsSystem,
  runAsTenant,
  updateModelRole,
} = await import(pathToFileURL(require.resolve("@rakazo/db")).href);
export const { chatDraftService, consumeDraft, enqueueDraft, prepareChatDispatch } = await import(
  pathToFileURL(require.resolve("@rakazo/db/torchling-bot-drafts")).href
);
export const { routerSettings, routerVersion } = await import(
  pathToFileURL(require.resolve("@rakazo/adapters")).href
);
export const { routePlanStore } = await import(
  pathToFileURL(require.resolve("@rakazo/adapters/test-torchling")).href
);
export const { accountUsage, bindProjectDispatch } = await import(
  pathToFileURL(require.resolve("@rakazo/api/test-torchling")).href
);
