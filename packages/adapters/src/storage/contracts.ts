import { randomUUID } from "node:crypto";
import type { SecretStore } from "@rakazo/adapter-kit";
import { z } from "zod";

export const storageInput = z.strictObject({
  id: z
    .string()
    .regex(/^[\w-]{1,200}$/)
    .optional(),
  parent: z
    .string()
    .regex(/^[\w-]{1,200}$/)
    .nullable()
    .optional(),
  name: z.string().trim().min(1).max(200).optional(),
  media: z
    .string()
    .regex(/^[\w.+-]+\/[\w.+-]+$/)
    .optional(),
  content: z.string().max(22500000).optional(),
  q: z.string().max(200).optional(),
  view: z.enum(["trash", "recent", "normal"]).optional(),
});
export type StorageInput = z.infer<typeof storageInput>;
export type StoredFile = {
  id: string;
  name: string;
  folder: boolean;
  parent: string | null;
  media: string;
  size: number;
  modified: string;
};
export type StorageResult = {
  rows?: StoredFile[];
  folders?: StoredFile[];
  id?: string;
  content?: string;
  name?: string;
  media?: string;
  used?: number;
  quota?: number;
};
export type StorageCredentials = { refresh: string; subject: string };
export interface StorageProvider {
  label: string;
  setup: string;
  configured: boolean;
  authorization(state: string, challenge: string): string;
  exchange(code: string, verifier: string): Promise<StorageCredentials>;
  perform(
    credentials: StorageCredentials,
    op: string,
    input: StorageInput,
    check: () => Promise<void>,
    root?: string | null,
  ): Promise<StorageResult>;
}
export type StorageIdentity = { org: string; userId: string; spaceId: string };
export function storageVault(store: SecretStore, id: StorageIdentity) {
  const recordId = JSON.stringify(["storage", id.org, id.userId]);
  return {
    async seal(value: string) {
      const operationId = randomUUID();
      const record = await store.put(
        value,
        {
          operationId,
          traceId: operationId,
          userId: id.userId,
          spaceId: id.spaceId,
          signal: new AbortController().signal,
        },
        { ephemeral: true, recordId },
      );
      if (store.isRemote(record.ref)) throw Error("Inline storage required");
      return record.ref;
    },
    open: (ref: string) => store.load(ref, recordId),
    async credentials(ref: string) {
      return z
        .object({ refresh: z.string().min(1), subject: z.string().min(1) })
        .parse(JSON.parse(await store.load(ref, recordId)));
    },
  };
}
