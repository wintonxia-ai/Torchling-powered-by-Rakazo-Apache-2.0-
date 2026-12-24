import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  acceptOfficeReceipt,
  memoryOfficeReceiptClient,
  officeEventHash,
  recordOfficeSave,
} from "./office-receipt-store.js";

const org = "org";
const docId = randomUUID();
const roomId = randomUUID();
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

describe("office receipt store", () => {
  it("records snapshot, candidate and a single final receipt idempotently", async () => {
    const client = memoryOfficeReceiptClient();
    const snapshotHash = officeEventHash({
      roomId,
      status: 6,
      requestId: "req-1",
      contentSha256: sha("snap"),
    });
    const first = await recordOfficeSave(client, {
      org,
      docId,
      roomId,
      kind: "snapshot",
      eventHash: snapshotHash,
      baseRevisionId: randomUUID(),
      baseEtag: "revision-1",
      contentSha256: sha("snap"),
      storageBackend: "local_managed",
      storageKey: "office/snap",
      sizeBytes: 4,
      actorRef: "editor",
    });
    const replay = await recordOfficeSave(client, {
      org,
      docId,
      roomId,
      kind: "snapshot",
      eventHash: snapshotHash,
      baseRevisionId: first.receipt.baseRevisionId,
      baseEtag: "revision-1",
      contentSha256: sha("snap"),
      storageBackend: "local_managed",
      storageKey: "office/snap",
      sizeBytes: 4,
      actorRef: "editor",
    });
    expect(replay.replayed).toBe(true);
    await recordOfficeSave(client, {
      org,
      docId,
      roomId,
      kind: "candidate",
      parentId: first.receipt.receiptId,
      eventHash: officeEventHash({ roomId, status: 60, contentSha256: sha("cand") }),
      baseRevisionId: first.receipt.baseRevisionId,
      baseEtag: "revision-1",
      contentSha256: sha("cand"),
      storageBackend: "local_managed",
      storageKey: "office/cand",
      sizeBytes: 4,
      actorRef: "ai",
    });
    const final = await recordOfficeSave(client, {
      org,
      docId,
      roomId,
      kind: "final",
      eventHash: officeEventHash({ roomId, status: 2, contentSha256: sha("final") }),
      baseRevisionId: first.receipt.baseRevisionId,
      baseEtag: "revision-1",
      contentSha256: sha("final"),
      sizeBytes: 5,
      actorRef: "editor",
    });
    const again = await recordOfficeSave(client, {
      org,
      docId,
      roomId,
      kind: "final",
      eventHash: officeEventHash({ roomId, status: 2, contentSha256: sha("final") }),
      baseRevisionId: first.receipt.baseRevisionId,
      baseEtag: "revision-1",
      contentSha256: sha("final"),
      sizeBytes: 5,
      actorRef: "editor",
    });
    expect(again.replayed).toBe(true);
    expect(client.rows.filter((row) => row.kind === "final")).toHaveLength(1);
    await expect(
      recordOfficeSave(client, {
        org,
        docId,
        roomId,
        kind: "final",
        eventHash: officeEventHash({ roomId, status: 2, contentSha256: sha("other") }),
        baseRevisionId: first.receipt.baseRevisionId,
        baseEtag: "revision-1",
        contentSha256: sha("other"),
        sizeBytes: 5,
        actorRef: "editor",
      }),
    ).rejects.toMatchObject({ code: "OFFICE_FINAL_EXISTS" });
    const accepted = await acceptOfficeReceipt(client, {
      org,
      docId,
      roomId,
      receiptId: final.receipt.receiptId,
      revisionId: randomUUID(),
      commit: async () => ({ revisionId: randomUUID() }),
    });
    expect(accepted.replayed).toBe(false);
  });
});
