import { oc } from "@orpc/contract";
import * as z from "zod";
import {
  AnalyticsAppVersion,
  AnalyticsSurface,
  ModelSignInCancelReason,
} from "../account/analytics.js";
import { Id, ThinkingLevelSchema } from "../ids.js";
import { SettingsScopeSchema } from "../settings-scope.js";
import { DeploymentModelSettingsSchema, DeploymentModelUpdateSchema } from "./deployment-model.js";
import {
  MediaModelChoiceSchema,
  MediaModelRoleSchema,
  MediaModelsViewSchema,
} from "./media-models.js";
import {
  EnterpriseCnySchema,
  EnterpriseMediaKindSchema,
  EnterpriseModelOptionsSchema,
  EnterprisePresetSchema,
  ModelApiProtocolSchema,
  ModelCatalogEntrySchema,
  ModelConnectInputSchema,
  ModelConnectionLabelSchema,
  ModelConnectionTargetSchema,
  ModelCredentialSchema,
  ModelDisconnectPreviewSchema,
  ModelOAuthBeginSchema,
  ModelSettingsSaveSchema,
  modelChoiceListSchema,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  OrganizationModelConnectInputSchema,
} from "./model-connections.js";
import { ModelHeadersSchema } from "./model-headers.js";
import {
  ModelRoleChoiceSchema,
  ModelRoleSchema,
  ModelRoleUpdateSchema,
  ModelRoleViewSchema,
} from "./model-roles.js";
import {
  BotVoiceIdSchema,
  MAX_TRANSCRIPTION_VOCABULARY_LENGTH,
  VoiceCatalogEntrySchema,
  VoiceCredentialSchema,
  VoiceInfoSchema,
  VoiceModelInfoSchema,
  VoiceStatusSchema,
} from "./voice.js";

const OrganizationModelConnectionSchema = z.object({
  id: Id,
  provider: z.string(),
  modelId: z.string(),
  label: z.string(),
});

const glossaryScope = z.enum(["org", "personal"]);
const glossaryEntry = z.strictObject({
  kind: z.enum(["misheard", "pin"]),
  wrong_text: z.string().max(160),
  correct_text: z.string().max(160),
});
const glossaryChange = z.object({ count: z.number() });
const glossaryIssues = z.array(z.object({ line: z.number(), message: z.string() }));
const voiceScope = z.object({ scope: SettingsScopeSchema.or(z.literal("org")).optional() });
export const modelsRpc = {
  models: {
    organizationConnections: {
      pool: oc.output(
        z.object({
          revision: z.number().int(),
          monthlyBudgetCny: EnterpriseCnySchema,
          presets: z.array(EnterprisePresetSchema),
          connections: z.array(
            OrganizationModelConnectionSchema.extend({
              enabled: z.boolean(),
              groupSize: z.number().int(),
              media: z.boolean(),
              ...EnterpriseModelOptionsSchema.shape,
              invalid: z.boolean().optional(),
            }),
          ),
          roles: z.array(
            z.object({
              role: z.enum(["main", "approval", "computer", "media"]),
              position: z.number().int(),
              id: Id,
            }),
          ),
        }),
      ),
      managePool: oc
        .input(
          z.discriminatedUnion("action", [
            z.strictObject({
              action: z.literal("create"),
              revision: z.number().int().nonnegative(),
              connection: OrganizationModelConnectInputSchema.safeExtend(
                EnterpriseModelOptionsSchema.shape,
              ),
            }),
            z.strictObject({
              action: z.literal("budget"),
              revision: z.number().int().nonnegative(),
              monthlyBudgetCny: EnterpriseCnySchema,
            }),
            z.strictObject({
              action: z.literal("configure"),
              revision: z.number().int().nonnegative(),
              id: Id,
              label: ModelConnectionLabelSchema,
              options: EnterpriseModelOptionsSchema,
            }),
            z.strictObject({
              action: z.literal("rotate"),
              revision: z.number().int().nonnegative(),
              id: Id,
              apiKey: z.string().trim().min(8).max(8192),
              baseUrl: z.string().trim().max(2048).optional(),
            }),
            z.strictObject({
              action: z.literal("toggle"),
              revision: z.number().int().nonnegative(),
              id: Id,
              enabled: z.boolean(),
            }),
            z.strictObject({
              action: z.literal("remove"),
              revision: z.number().int().nonnegative(),
              id: Id,
            }),
            z.strictObject({
              action: z.literal("assign"),
              revision: z.number().int().nonnegative(),
              role: z.enum(["main", "approval", "computer", "media"]),
              ids: z.array(Id).max(100),
              mediaKind: EnterpriseMediaKindSchema.optional(),
            }),
          ]),
        )
        .output(z.object({ ok: z.literal(true) })),
      available: oc.output(
        z.object({
          connections: z.array(OrganizationModelConnectionSchema),
          selectedId: Id.nullable(),
          canManage: z.boolean(),
        }),
      ),
      select: oc.input(z.object({ id: Id.nullable() })).output(z.object({ ok: z.literal(true) })),
      list: oc.input(z.object({})).output(z.array(OrganizationModelConnectionSchema)),
      create: oc
        .input(OrganizationModelConnectInputSchema)
        .output(OrganizationModelConnectionSchema),
      remove: oc.input(z.object({ id: Id })).output(z.object({ ok: z.literal(true) })),
    },
    forRole: oc
      .input(z.object({ role: ModelRoleSchema, expectedUserId: Id.optional() }))
      .output(z.array(ModelCatalogEntrySchema)),
    role: oc
      .input(
        z.object({
          role: ModelRoleSchema,
          expectedUserId: Id.optional(),
          scope: SettingsScopeSchema.optional(),
        }),
      )
      .output(ModelRoleViewSchema),
    setRole: oc
      .input(
        ModelRoleUpdateSchema.extend({
          role: ModelRoleSchema,
          expectedUserId: Id.optional(),
          scope: SettingsScopeSchema.optional(),
        }),
      )
      .output(ModelRoleViewSchema),
    media: oc
      .input(z.object({ expectedUserId: Id.optional(), scope: SettingsScopeSchema.optional() }))
      .output(MediaModelsViewSchema),
    setMedia: oc
      .input(
        MediaModelChoiceSchema.extend({
          role: MediaModelRoleSchema,
          expectedUserId: Id.optional(),
          scope: SettingsScopeSchema.optional(),
        }),
      )
      .output(MediaModelsViewSchema),
    list: oc.output(z.array(ModelCatalogEntrySchema)),
    credentials: oc.output(z.array(ModelCredentialSchema)),
    backups: oc.output(z.array(ModelRoleChoiceSchema)),
    setBackups: oc
      .input(modelChoiceListSchema(ModelRoleChoiceSchema))
      .output(z.object({ ok: z.literal(true) })),
    connect: oc
      .input(
        ModelConnectInputSchema.and(
          z.object({
            surface: AnalyticsSurface.optional(),
            appVersion: AnalyticsAppVersion.optional(),
          }),
        ),
      )
      .output(ModelCredentialSchema),
    probeOpenAiCompatible: oc
      .input(
        z.object({
          baseUrl: z.string(),
          credentialId: z.string().optional(),
          headers: ModelHeadersSchema.optional(),
          apiKey: z.string().optional(),
          apiProtocol: ModelApiProtocolSchema.optional(),
        }),
      )
      .output(z.object({ models: z.array(z.string()) })),
    probeCatalog: oc
      .input(
        z.object({
          provider: z.string().trim().min(1),
          apiKey: z.string().trim().min(8),
        }),
      )
      .output(z.object({ models: z.array(z.string()) })),
    beginOAuth: oc
      .input(
        z.object({
          provider: z.string(),
          label: z.string().optional(),
          /** Signs an existing connection in again; null adds another, as connect does. */
          credentialId: ModelConnectionTargetSchema,
          modelId: z.string().optional(),
          thinkingLevel: ThinkingLevelSchema.nullable().optional(),
          makeDefault: z.boolean().optional(),
          scope: SettingsScopeSchema.optional(),
          /** No loopback listener (web, mobile): the provider shows a code to paste instead. */
          codePage: z.boolean().optional(),
          surface: AnalyticsSurface.optional(),
          appVersion: AnalyticsAppVersion.optional(),
        }),
      )
      .output(ModelOAuthBeginSchema),
    submitOAuthCode: oc
      .input(z.object({ loginId: z.string(), code: z.string().trim().min(1).max(8_192) }))
      .output(z.object({ ok: z.literal(true) })),
    completeOAuth: oc
      .input(z.object({ loginId: z.string() }))
      .output(
        z.discriminatedUnion("status", [
          z.object({ status: z.literal("pending") }),
          z.object({ status: z.literal("ready") }),
          z.object({ status: z.literal("error"), error: z.string() }),
        ]),
      ),
    finishOAuth: oc.input(z.object({ loginId: z.string() })).output(ModelCredentialSchema),
    cancelOAuth: oc
      .input(z.object({ loginId: z.string(), reason: ModelSignInCancelReason.optional() }))
      .output(z.object({ ok: z.literal(true) })),
    setDefault: oc
      .input(
        z.object({
          provider: z.string(),
          modelId: z.string(),
          thinkingLevel: ThinkingLevelSchema.nullable().optional(),
        }),
      )
      .output(z.object({ ok: z.literal(true) })),
    rename: oc
      .input(z.object({ credentialId: Id, label: ModelConnectionLabelSchema }))
      .output(z.object({ ok: z.literal(true) })),
    saveModelSettings: oc.input(ModelSettingsSaveSchema).output(z.object({ ok: z.literal(true) })),
    /** What disconnecting this connection takes with it, for the question that asks first. */
    disconnectPreview: oc
      .input(z.object({ provider: z.string().trim().min(1), credentialId: Id }))
      .output(ModelDisconnectPreviewSchema),
    /** Removes one connection, or every connection of the provider when older apps omit it. */
    disconnect: oc
      .input(z.object({ provider: z.string().trim().min(1), credentialId: Id.optional() }))
      .output(z.object({ ok: z.literal(true) })),
    /** Admin choice of the model members without their own run on, over the environment's. */
    deployment: {
      get: oc.output(DeploymentModelSettingsSchema),
      update: oc.input(DeploymentModelUpdateSchema).output(DeploymentModelSettingsSchema),
    },
  },
  voice: {
    glossaryList: oc.output(
      z.object({
        org: z.array(glossaryEntry),
        personal: z.array(glossaryEntry),
        canManage: z.boolean(),
        inactive: z.number(),
      }),
    ),
    glossaryUpsert: oc
      .input(
        z.strictObject({
          scope: glossaryScope,
          entry: glossaryEntry,
          previous: glossaryEntry.optional(),
        }),
      )
      .output(glossaryChange),
    glossaryDelete: oc
      .input(z.strictObject({ scope: glossaryScope, previous: glossaryEntry }))
      .output(glossaryChange),
    glossaryImport: oc
      .input(
        z.strictObject({
          scope: glossaryScope,
          content: z.string().max(340000),
          commit: z.boolean(),
        }),
      )
      .output(glossaryChange.extend({ issues: glossaryIssues, committed: z.boolean() })),
    glossaryPreview: oc.input(z.strictObject({ text: z.string().max(4000) })).output(
      z.object({
        before: z.string(),
        text: z.string(),
        replacements: z.array(z.object({ from: z.string(), to: z.string() })),
      }),
    ),
    catalog: oc.output(z.array(VoiceCatalogEntrySchema)),
    status: oc.input(voiceScope.optional()).output(VoiceStatusSchema),
    credentials: oc.input(voiceScope.optional()).output(z.array(VoiceCredentialSchema)),
    connect: oc
      .input(
        z
          .object({
            provider: z.string(),
            /**
             * Optional for a self-hosted server, for providers without keys, and for a provider
             * the account's model connection authenticates (the catalog's `modelConnection`).
             */
            apiKey: z.string().max(4096).default(""),
            /** With no key, the account's model connection voice uses; omitted uses the preferred one. */
            modelCredentialId: z.string().min(1).max(64).optional(),
            voiceId: z.string().max(120).optional(),
            speechModel: z.string().max(64).optional(),
            /** Self-hosted (OpenAI-compatible) server address and model ids. */
            baseUrl: z.string().max(2048).optional(),
            /** Blank means the server at `baseUrl` transcribes; omitted keeps the saved one. */
            sttBaseUrl: z.string().max(2048).optional(),
            /** Sent only to the transcription server; blank keeps the saved one. */
            sttApiKey: z.string().max(4096).optional(),
            ttsModel: z.string().max(200).optional(),
            sttModel: z.string().max(200).optional(),
            /** Omitted keeps the hint for the same server. Blank clears it. */
            transcriptionVocabulary: z
              .string()
              .trim()
              .max(MAX_TRANSCRIPTION_VOCABULARY_LENGTH)
              .optional(),
            /** Where the connection becomes the default voice. */
            scope: voiceScope.shape.scope,
          })
          .superRefine((input, ctx) => {
            // Hosted keys are checked by the server, which knows which providers are keyless.
            if (input.provider === OPENAI_COMPATIBLE_PROVIDER_ID && !input.baseUrl?.trim()) {
              ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "Enter a server URL." });
            }
          }),
      )
      .output(VoiceCredentialSchema),
    disconnect: oc
      .input(voiceScope.extend({ provider: z.string().min(1) }))
      .output(z.object({ ok: z.literal(true) })),
    setVoice: oc
      .input(
        voiceScope.extend({
          voiceId: BotVoiceIdSchema,
          provider: z.string().optional(),
        }),
      )
      .output(VoiceStatusSchema),
    setSpeechModel: oc
      .input(
        voiceScope.extend({
          provider: z.string().min(1),
          speechModel: z.string().max(64),
        }),
      )
      .output(VoiceCredentialSchema),
    voices: oc
      .input(
        voiceScope.extend({
          provider: z.string().optional(),
          /** BCP-47 tag or ISO 639-1 code; providers narrow it to what they support. */
          language: z.string().max(35).optional(),
        }),
      )
      .output(z.array(VoiceInfoSchema)),
    models: oc
      .input(voiceScope.extend({ provider: z.string().min(1) }))
      .output(z.array(VoiceModelInfoSchema)),
    prepare: oc
      .input(
        z.object({
          text: z.string().max(20000),
          voiceId: BotVoiceIdSchema.optional(),
          botId: Id.optional(),
          scope: SettingsScopeSchema.optional(),
        }),
      )
      .output(z.object({ ready: z.boolean(), utterances: z.array(z.string()) })),
  },
};
