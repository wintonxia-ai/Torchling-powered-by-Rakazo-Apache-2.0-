import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readdir, realpath, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { S3Client } from "@aws-sdk/client-s3";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import type { DocumentNamespace } from "@rakazo/contracts/doc-engine";
import type { DocTx, Publication } from "@rakazo/db/doc-engine";
import { DocError, hasCollabSchema, requireDoc } from "@rakazo/db/doc-engine";
import { inspectContent } from "./content-inspector.js";

export type BlobRef = Pick<Publication, "backend" | "key">;
type Candidate = { key: string; modified: number };
export interface BlobStore {
  backend: Publication["backend"];
  put(key: string, data: Buffer): Promise<void>;
  read(key: string, offset?: number, length?: number): Promise<Buffer>;
  remove(key: string): Promise<void>;
  objects(org: string): AsyncIterable<Candidate>;
}
const segment = (v: string) => Buffer.from(v).toString("base64url");
function prefix(org: string) {
  return `ns/${/^[a-zA-Z0-9_-]+$/.test(org) ? org : `~${segment(org)}`}/`;
}
function valid(key: string) {
  requireDoc(
    /^ns\/[~\w-]+\/torchling-(?:attachments|knowledge|artifacts|generated|temp)\/[a-f0-9-]{36}\/rev\/[a-f0-9-]{36}\/[a-f0-9]{64}$/.test(
      key,
    ),
    "BAD_STORAGE_KEY",
    400,
  );
  return key;
}
export function localManaged(folder: string): BlobStore {
  requireDoc(isAbsolute(folder), "BLOB_ROOT_REQUIRED", 503);
  const root = resolve(folder);
  async function safe(key: string, create = false) {
    const path = join(root, valid(key));
    if (create) await mkdir(root, { recursive: true, mode: 0o700 });
    const base = await realpath(root);
    let dir = base;
    for (const part of relative(root, dirname(path)).split(sep)) {
      dir = join(dir, part);
      if (create)
        try {
          await mkdir(dir, { mode: 0o700 });
        } catch (e) {
          if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
        }
      const info = await lstat(dir);
      requireDoc(info.isDirectory() && !info.isSymbolicLink() && (await realpath(dir)) === dir);
    }
    return join(base, key);
  }
  async function* walk(folder: string, depth = 0): AsyncIterable<Candidate> {
    if (depth > 4) return;
    const dir = join(root, folder);
    const meta = await lstat(dir).catch(() => null);
    if (!meta?.isDirectory() || meta.isSymbolicLink()) return;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const key = `${folder}/${entry.name}`;
      if (entry.isDirectory()) yield* walk(key, depth + 1);
      else if (entry.isFile() && /^[a-f0-9]{64}$/.test(entry.name) && depth === 4)
        yield { key: valid(key), modified: (await lstat(join(root, key))).mtimeMs };
    }
  }
  return {
    backend: "local_managed",
    async put(key, data) {
      const dest = await safe(key, true),
        temp = `${dest}.${randomUUID()}.tmp`;
      const file = await open(temp, "wx", 0o600);
      try {
        try {
          await file.writeFile(data);
          await file.sync();
        } finally {
          await file.close();
        }
        // A same-volume atomic hard link also rejects an existing final key.
        await link(temp, dest);
      } finally {
        await unlink(temp);
      }
    },
    async read(key, offset = 0, length) {
      const path = await safe(key);
      requireDoc((await lstat(path)).isFile());
      const fd = await open(path, "r");
      try {
        const size = (await fd.stat()).size;
        const data = Buffer.alloc(length ?? size - offset);
        let pos = 0;
        while (pos < data.length) {
          const { bytesRead } = await fd.read(data, pos, data.length - pos, offset + pos);
          requireDoc(bytesRead, "STORAGE_TRUNCATED", 503);
          pos += bytesRead;
        }
        return data;
      } finally {
        await fd.close();
      }
    },
    async remove(key) {
      await unlink(await safe(key)).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
    },
    objects: (org) => walk(prefix(org).slice(0, -1)),
  };
}
export function s3Compatible(client: S3Client, bucket: string): BlobStore {
  const object = (key: string) => ({ Bucket: bucket, Key: valid(key) });
  return {
    backend: "s3_compatible",
    async put(key, data) {
      await client.send(
        new PutObjectCommand({
          ...object(key),
          IfNoneMatch: "*",
          Body: data,
          ChecksumSHA256: createHash("sha256").update(data).digest("base64"),
        }),
      );
    },
    async read(key, offset = 0, length) {
      const result = await client.send(
        new GetObjectCommand({
          ...object(key),
          Range:
            offset || length !== undefined
              ? `bytes=${offset}-${length !== undefined ? offset + length - 1 : ""}`
              : undefined,
        }),
      );
      requireDoc(result.Body, "STORAGE_UNAVAILABLE", 503);
      return Buffer.from(await result.Body.transformToByteArray());
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand(object(key)));
    },
    async *objects(org) {
      let marker: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix(org),
            ContinuationToken: marker,
          }),
        );
        for (const o of page.Contents ?? [])
          if (o.Key && o.LastModified)
            yield { key: valid(o.Key), modified: o.LastModified.getTime() };
        marker = page.NextContinuationToken;
      } while (marker);
    },
  };
}
export function legacyPgBytea(read: BlobStore["read"]): BlobStore {
  const denied = async () => {
    throw new DocError("LEGACY_READ_ONLY");
  };
  return {
    backend: "legacy_pg_bytea",
    read,
    put: denied,
    remove: denied,
    async *objects() {
      yield* [];
    },
  };
}
export async function publish(
  store: BlobStore,
  input: { org: string; namespace: DocumentNamespace; docId: string; name: string; bytes: Buffer },
): Promise<Publication> {
  const { bytes, name, namespace, docId, org } = input;
  const { mime, sha256 } = inspectContent(name, bytes);
  const id = randomUUID(),
    key = valid(`${prefix(org) + namespace}/${docId}/rev/${id}/${sha256}`);
  await store.put(key, bytes);
  return { key, id, backend: store.backend, sha256, mime, size: bytes.length };
}
export async function publishThenCommit<T>(
  store: BlobStore,
  input: Parameters<typeof publish>[1],
  commit: (p: Publication) => Promise<T>,
  referenced: (key: string) => Promise<boolean>,
) {
  const object = await publish(store, input);
  try {
    return await commit(object);
  } catch (e) {
    // An interrupted COMMIT may have succeeded. Preserve the object if the database is unavailable.
    if (!(await referenced(object.key).catch(() => true)))
      await store.remove(object.key).catch(() => undefined);
    throw e;
  }
}
export async function collectOrphans(
  store: BlobStore,
  org: string,
  referenced: (key: string) => Promise<boolean>,
  now = Date.now(),
) {
  let count = 0;
  for await (const item of store.objects(org)) {
    if (item.modified + 3600000 >= now || (await referenced(item.key))) continue;
    await store.remove(item.key);
    count++;
  }
  return count;
}
export async function verifyBackendReadabilityAndRollback(
  current: BlobStore,
  candidate: BlobStore,
  expected: readonly Pick<Publication, "key" | "sha256">[],
) {
  try {
    for (const row of expected)
      requireDoc(
        createHash("sha256")
          .update(await candidate.read(row.key))
          .digest("hex") === row.sha256,
        "STORAGE_MISMATCH",
        503,
      );
    return { store: candidate, rolledBack: false };
  } catch {
    return { store: current, rolledBack: true };
  }
}

/** Stable storage surface for importers, upload sessions and migrations. */
export class DocumentBlobStore {
  constructor(readonly active: BlobStore) {}
  putObject(input: Parameters<typeof publish>[1]) {
    return publish(this.active, input);
  }
  getRange(key: string, start: number, length: number) {
    requireDoc(
      Number.isSafeInteger(start) &&
        Number.isSafeInteger(length) &&
        start >= 0 &&
        length > 0 &&
        length <= 536870912,
      "INVALID_RANGE",
      400,
    );
    return this.active.read(key, start, length);
  }
  async headObject(key: string) {
    const data = await this.active.read(key);
    return { sizeBytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
  }
  deleteObject(key: string) {
    return this.active.remove(key);
  }
  verifyBackendReadabilityAndRollback(
    next: BlobStore,
    expected: readonly Pick<Publication, "key" | "sha256">[],
  ) {
    return verifyBackendReadabilityAndRollback(this.active, next, expected);
  }
}

// Also used when COMMIT was interrupted. Y updates are inline bytea, their seed is a revision.
export async function referencedDocumentBlob(tx: DocTx, org: string, key: string) {
  const extra = (await hasCollabSchema(tx))
    ? ` union all select 1 from a_doc_office_receipts where org=$1 and storage_key=$2
 union all select 1 from a_doc_collab_rooms r join a_doc_revisions v on (v.org,v.doc_id,v.id)=(r.org,r.doc_id,r.base_revision_id)
 where r.org=$1 and v.storage_key=$2`
    : "";
  return !!(
    await tx.query(
      `select 1 from a_doc_revisions where org=$1 and storage_key=$2${extra} limit 1`,
      [org, key],
    )
  ).rowCount;
}
