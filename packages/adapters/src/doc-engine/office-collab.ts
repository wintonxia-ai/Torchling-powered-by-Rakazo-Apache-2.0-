import type { OfficeCallback, OfficeCollabProvider } from "@rakazo/contracts/doc-engine";
import type { OfficeBoundTarget, OfficeJwtSecrets } from "../providers/office/onlyoffice/index.js";
import {
  assertBoundDownloadUrl,
  buildOfficeEditorConfig,
  dropOffice,
  forceSaveOffice,
  OFFICE_JWT_DIRECTIONS,
  officeJwtSecrets,
  pullBoundOfficeFile,
  readOfficeCallback,
  verifyOfficeDownloadRequest,
} from "../providers/office/onlyoffice/index.js";

export type OfficeProviderConfig = {
  secrets?: OfficeJwtSecrets;
  keySecret?: Uint8Array;
  downloadBaseUrl: string;
  callbackUrl: string;
  commandUrl: string;
  boundDownload: OfficeBoundTarget;
  fetchImpl?: typeof fetch;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
};

export function createOfficeProvider(config: OfficeProviderConfig): OfficeCollabProvider {
  const secrets = config.secrets ?? officeJwtSecrets(config.env);
  for (const direction of OFFICE_JWT_DIRECTIONS) {
    if (secrets[direction].byteLength < 32) throw new Error("OFFICE_JWT_SECRET");
  }
  const keySecret = config.keySecret ?? secrets.browser;
  const now = () => config.now?.() ?? Math.floor(Date.now() / 1000);
  const bound = config.boundDownload;
  return {
    async createConfig(input) {
      return buildOfficeEditorConfig(
        {
          secrets,
          keySecret,
          downloadBaseUrl: config.downloadBaseUrl,
          callbackUrl: config.callbackUrl,
          now,
        },
        input,
      );
    },
    async verifyDownload(request, downloadId) {
      await verifyOfficeDownloadRequest(request, downloadId, secrets, now());
    },
    async verifyCallback(request) {
      const callback: OfficeCallback = await readOfficeCallback(request, secrets, now());
      if (callback.kind === "snapshot" || callback.kind === "final")
        assertBoundDownloadUrl(callback.downloadUrl, bound);
      return callback;
    },
    async forceSave(documentKey, requestId) {
      await forceSaveOffice(
        {
          commandUrl: config.commandUrl,
          secrets,
          fetchImpl: config.fetchImpl,
          now,
        },
        documentKey,
        requestId,
      );
    },
    async drop(documentKey, participantId) {
      await dropOffice(
        {
          commandUrl: config.commandUrl,
          secrets,
          fetchImpl: config.fetchImpl,
          now,
        },
        documentKey,
        participantId,
      );
    },
  };
}

export {
  deriveDocumentKey,
  deriveParticipantId,
  OFFICE_SHEET_LIMIT,
  officeCollabEligible,
} from "../providers/office/onlyoffice/index.js";
export { pullBoundOfficeFile };
