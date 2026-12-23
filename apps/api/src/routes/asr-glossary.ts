import { ClientError } from "@rakazo/core";
import {
  applyAsrGlossary,
  changeGlossary,
  companyWorkspaceOrg,
  defaultAsrGlossary,
  importGlossary,
  listGlossary,
  readAsrGlossary,
} from "@rakazo/db";
import type { RouterContext } from "./context.js";

export function glossaryRoutes({ deps: { prisma }, authed }: RouterContext) {
  return {
    glossaryList: authed.voice.glossaryList.handler(({ context }) =>
      listGlossary(prisma, context.actor),
    ),
    glossaryUpsert: authed.voice.glossaryUpsert.handler(({ input, context }) =>
      changeGlossary(prisma, context.actor, input),
    ),
    glossaryDelete: authed.voice.glossaryDelete.handler(({ input, context }) =>
      changeGlossary(prisma, context.actor, input),
    ),
    glossaryImport: authed.voice.glossaryImport.handler(({ input, context }) =>
      importGlossary(prisma, context.actor, input),
    ),
    glossaryPreview: authed.voice.glossaryPreview.handler(async ({ input, context }) => {
      if (!companyWorkspaceOrg()) throw new ClientError("FORBIDDEN", "仅适用于企业工作区");
      const entries = await readAsrGlossary(prisma, context.actor);
      return {
        before: input.text,
        ...applyAsrGlossary(input.text, [...entries, ...defaultAsrGlossary()]),
      };
    }),
  };
}
