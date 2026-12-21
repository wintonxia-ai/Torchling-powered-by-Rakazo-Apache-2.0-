import { createHash, generateKeyPairSync, randomUUID, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { archiveBot } from "@rakazo/adapters";
import { configuration } from "@rakazo/core/node/torchlink-assertion";
import {
  createDb,
  createPool,
  enqueueBotTorchLinkLifecycle,
  enqueueBotTorchLinkLifecycleOnClient,
  runAsTenant,
} from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { consumeTorchLink, normalizeFingerprint } from "./torchlink-outbox.js";

const sqlRoot = "../../../yansheng/governance/stage-a/";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const fingerprint = Array(32).fill("AB").join(":");
it("P2-AC-01 keeps RT-18 declarative and pins the reviewed migration", () => {
  const name = "50-runtime/18-bot-torchlink-outbox.sql";
  const sql = read(sqlRoot + name);
  expect(sql.trimEnd().split("\n").length).toBeLessThanOrEqual(450);
  expect(sql).not.toMatch(/\b(function|procedure|trigger|do|execute|call|oneTimeBindingToken)\b/i);
  expect(sql.trimEnd()).toMatch(
    /REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;\s*COMMIT;$/,
  );
  const manifest = JSON.parse(read(sqlRoot + "00-manifest/order.json"));
  expect(manifest.rt18NoBusinessProcedures).toBe(true);
  expect(manifest.files).toContainEqual({
    path: name,
    sha256: createHash("sha256").update(sql).digest("hex"),
  });
});
it("P2-AC-02 skips unconfigured writes and keeps evolution on the app transaction", async () => {
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", undefined);
  const tx = {} as Parameters<typeof enqueueBotTorchLinkLifecycle>[0];
  for (const action of ["create", "archive"] as const)
    await enqueueBotTorchLinkLifecycle(tx, { action, botId: "b", userId: "u", spaceId: "s" });
  expect(configuration({})).toBe("MISSING_UPSTREAM_URL");
  expect(read("./torchlink-outbox.ts")).not.toContain("process.env");
  expect(read("./stage-a-composition/start.ts")).toContain("configuration(source)");
  const evolution = read("../../api/src/routes/stage-a/evolution/member-apply.ts");
  expect(evolution).toMatch(/p.mode === "add"\)\s*await enqueueBotTorchLinkLifecycle\(tx,/);
  expect(evolution).not.toMatch(/enqueueBotTorchLinkLifecycle\(c.db/);
  expect(read("../../api/src/routes/torchling-org/public-library/apply.ts")).not.toContain(
    "enqueueBotTorchLinkLifecycle",
  );
  expect(read("../../api/src/routes/torchling-org/studio.ts")).toMatch(
    /if \(target\)\s*await enqueueBotTorchLinkLifecycle\(tx,/,
  );
});
it("P2-AC-03 accepts only normalized SHA-256 fingerprints", () => {
  expect(normalizeFingerprint(fingerprint)).toBe("ab".repeat(32));
  expect(() => normalizeFingerprint("zz".repeat(32))).toThrow();
  expect(() => normalizeFingerprint("ab".repeat(31))).toThrow();
});

// Explicitly opt in only on a disposable local cluster with SQL 18 and pre-created test logins.
const testUrl = process.env.TORCHLINK_TEST_PG_URL;
it.runIf(testUrl)(
  "P2-AC-01..04 PG15 RLS, atomic archive, signed BFF delivery and revocation",
  async () => {
    const url = new URL(testUrl!);
    expect(url.hostname).toBe("127.0.0.1");
    expect(Number(url.port)).toBeGreaterThan(49152);
    expect(url.pathname).toBe("/p2");
    expect(url.username).toMatch(/^p2owner_/);
    const owner = createPool(url.href);
    url.username = "p2worker";
    const worker = createPool(url.href);
    url.username = "rakazo_app";
    const { prisma, pool } = createDb(url.href, { encryptContent: false });
    const org = randomUUID();
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const jtis = new Set<string>();
    const calls: {
      path: string;
      key: string;
      body: Record<string, string>;
      roles: string[];
      project: string;
      valid: boolean;
    }[] = [];
    const botId = "c" + randomUUID().replaceAll("-", "");
    const sentinel = "tlb_" + randomUUID();
    const logger = { warn: vi.fn() };
    const signal = new AbortController().signal;
    let stop: "pending" | "confirmed" | "error" | "stale" | "wrong" = "pending";
    let replay = false;
    let conflicts = false,
      failProvision = false,
      timeout = false,
      pendingChannels = false;
    let remoteStatus = "active";
    let mismatch = false;
    let pendingResponse = false;
    const bots = new Map<string, Record<string, unknown>>();
    const server = createServer(async (req, res) => {
      const path = req.url!;
      const jwt = String(req.headers["x-torchlink-host-assertion"]);
      const [head, claims, sig] = jwt.split(".");
      const parsed = JSON.parse(Buffer.from(claims!, "base64url").toString());
      const valid =
        verify(null, Buffer.from(head + "." + claims), publicKey, Buffer.from(sig!, "base64url")) &&
        !jtis.has(parsed.jti) &&
        parsed.exp - parsed.iat === 45 &&
        parsed.tenantId === org &&
        req.headers["x-torchlink-client"] === "torchling-outbox-worker/2.6";
      jtis.add(parsed.jti);
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw || "{}");
      calls.push({
        path,
        key: String(req.headers["idempotency-key"]),
        body,
        roles: parsed.roles,
        project: parsed.projectId,
        valid,
      });
      function respond(status: number, data: unknown) {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
      }
      if (path === "/api/v1/bots" && req.method === "POST") {
        const bot = {
          ...body,
          id: "tl-" + body.externalBotId,
          internalId: "agent-" + body.externalBotId,
          status: "pending_approval",
          org: "Example",
          approver: "待企业管理员批准",
          since: "刚刚创建",
          allowed: [],
          forbidden: [],
          changes: [],
          nationalAicSlot: { status: "unassigned", note: "" },
          acpsSandbox: { formatValid: false, note: "" },
          e2PublicCard: {
            publisherDomain: "example.invalid",
            verificationLevel: "E2",
            selfAssertedNote: "",
            knownRevocationHistory: [],
          },
        };
        if (timeout) {
          req.destroy();
          return;
        }
        if (failProvision) return respond(422, {});
        bots.set(body.externalBotId, bot);
        return body.externalBotId === botId
          ? respond(409, { code: "HTTP_ERROR" })
          : respond(201, bot);
      }
      if (path.startsWith("/api/v1/bots?externalBotId=")) {
        const match = bots.get(decodeURIComponent(path.split("=")[1]!));
        return respond(200, match ? [match] : []);
      }
      const id = path.split("/")[4]!;
      const record = bots.get(id.slice(3));
      if (!record) return respond(404, { code: "HTTP_ERROR" });
      const cert = {
        certId: "c1",
        botId: id,
        algorithm: "Ed25519",
        serialNumber: "7A",
        sha256Fingerprint: fingerprint,
        subjectDn: "CN=example",
        publicKeyPem: "fixture",
        certificatePem: "fixture",
        notBefore: "2026-01-01",
        notAfter: "2027-01-01",
        status: "active",
      };
      if (conflicts) {
        if (req.method === "POST")
          return respond(409, pendingResponse ? { code: "unknown_channels_pending" } : {});
        return respond(200, {
          ...record,
          id: mismatch ? "other" : record.id,
          status: remoteStatus,
          certificate: cert,
          overallRevocationStatus: pendingChannels ? "unknown_channels_pending" : "all_confirmed",
        });
      }
      if (path.endsWith("/approve"))
        return respond(200, {
          bot: { ...record, status: "active", certificate: cert },
          provisionedMailbox: "Bot@Example.invalid",
          provisionedAccountId: "acct",
          bindingTokenExpiresAt: "2026-12-31T00:00:00Z",
          bindingTokenNote: "fixture",
          ...(replay
            ? { bindingTokenRedacted: true, idempotentReplay: true, bindingTokenHint: "hint" }
            : { oneTimeBindingToken: sentinel }),
        });
      if (path.endsWith("/certificate/issue")) return respond(200, { ...cert, serialNumber: "7B" });
      if (path.endsWith("/stop-and-handover")) {
        if (stop === "error") return respond(502, { message: sentinel });
        const stoppedAt = "2026-12-19T00:00:00Z";
        return respond(200, {
          handoverId: "ho-" + id,
          botId: stop === "wrong" ? "other" : id,
          botName: record.name,
          stoppedAt,
          mailboxRemainsHumanUsable: true,
          successorType: "none",
          acceptanceStatus: "not_assigned",
          pendingReplies: [],
          pendingDrafts: [],
          unknownSends: [],
          packageMetadata: {
            packageId: "pkg",
            createdAt: stoppedAt,
            lastCompleteSyncAt: stoppedAt,
            revokedBotId: id,
            revokedBotName: record.name,
            mailbox: record.mailbox,
            manifestSha256: "0".repeat(64),
            encryptedSections: ["ops", "sensitive"],
            quorumPolicy: "fixture",
            encryptedPackageDownloadUrl: "/package",
            signatureFingerprint: "fixture",
            pendingThreadsCount: 0,
            pendingDraftsCount: 0,
            unknownSendActionsCount: 0,
            offlineCliCommand: "fixture",
          },
          revocations: [
            "app_password",
            "oauth_token_consent",
            "active_session",
            "forwarding_filter_rule",
            "caldav_token",
            "mailbox_human_usability",
          ].map((channelType) => ({
            channelId: channelType,
            channelType,
            channelName: channelType,
            state: stop === "pending" ? "pending_verification" : "revoked_confirmed",
            status: stop === "pending" ? "unknown" : "confirmed",
            updatedAt: stoppedAt,
            authorizationEndedAt: stoppedAt,
            internalBlockedAt: stoppedAt,
            submittedAt: stoppedAt,
            providerAcceptedAt: stoppedAt,
            providerReceiptAt: stop === "pending" ? null : stoppedAt,
            detail: "fixture",
          })),
          overallRevocationStatus:
            stop === "pending" ? "unknown_channels_pending" : "all_confirmed",
        });
      }
      return respond(200, { ...record, status: stop === "confirmed" ? "revoked" : "revoking" });
    });
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw Error("No mock address");
      const env = {
        TORCHLINK_BFF_BASE_URL: `http://127.0.0.1:${address.port}`,
        TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM: privateKey
          .export({ format: "pem", type: "pkcs8" })
          .toString(),
        TORCHLINK_HOST_ASSERTION_KID: "fixture",
        TORCHLINK_COMPANY_WORKSPACE_ORG: org,
        TORCHLING_ISOLATED_DRAFTS: "1",
      };
      const config = configuration(env);
      if (typeof config === "string") throw Error(config);
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
      const consume = () => consumeTorchLink(worker, org, config, signal, logger);
      const query = (sql: string, params: unknown[] = []) => owner.query(sql, params);
      await query(`INSERT INTO organization(id,name,slug,"createdAt") VALUES($1,'Test',$1,now())`, [
        org,
      ]);
      const states = async (id: string) =>
        (
          await query(
            `SELECT * FROM torchling_governance.a_bot_torchlink_bindings WHERE host_bot_id=$1`,
            [id],
          )
        ).rows[0];
      const events = async (id: string) =>
        (
          await query(
            `SELECT * FROM torchling_governance.a_bot_external_outbox WHERE host_bot_id=$1 ORDER BY seq`,
            [id],
          )
        ).rows;
      async function create(id: string, role: string) {
        const actor = { userId: "u" + id, spaceId: "s" + id };
        await query(`INSERT INTO "user"(id,email,name,"updatedAt") VALUES($1,$2,'Test',now())`, [
          actor.userId,
          id + "@example.invalid",
        ]);
        await query(
          `INSERT INTO member(id,"userId","organizationId",role,"createdAt") VALUES($1,$1,$2,$3,now())`,
          [actor.userId, org, role],
        );
        await query(`INSERT INTO spaces(id,name,"organizationId") VALUES($1,'Test',$2)`, [
          actor.spaceId,
          org,
        ]);
        await query(
          `INSERT INTO space_members(id,"userId","spaceId","organizationId","createdAt") VALUES($1,$1,$2,$3,now())`,
          [actor.userId, actor.spaceId, org],
        );
        const bot = { ...actor, id, name: "Assistant", archivedAt: null };
        await runAsTenant(actor, () =>
          prisma.$transaction(async (tx) => {
            await tx.bot.create({ data: { ...bot, color: "blue" } });
            await enqueueBotTorchLinkLifecycle(tx, {
              ...actor,
              orgId: org,
              botId: id,
              action: "create",
            });
          }),
        );
        return {
          async retry() {
            const client = await pool.connect();
            try {
              await client.query("BEGIN");
              await client.query("SET LOCAL ROLE rakazo_app");
              await client.query(
                "select set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)",
                [org, actor.spaceId, actor.userId],
              );
              const result = await enqueueBotTorchLinkLifecycleOnClient(client, {
                ...actor,
                orgId: org,
                action: "ensure_or_retry",
                botId: id,
              });
              await client.query("COMMIT");
              return result;
            } catch (error) {
              await client.query("ROLLBACK");
              throw error;
            } finally {
              client.release();
            }
          },
          archive: () =>
            runAsTenant(actor, () =>
              archiveBot(
                { prisma } as Parameters<typeof archiveBot>[0],
                bot,
                { ...actor, traceId: id, operationId: id, signal },
                { orgId: org },
              ),
            ),
          rotate: () =>
            runAsTenant(actor, () =>
              prisma.$transaction((tx) =>
                enqueueBotTorchLinkLifecycle(tx, {
                  ...actor,
                  orgId: org,
                  botId: id,
                  action: "issue_cert",
                }),
              ),
            ),
        };
      }
      const disabled = randomUUID();
      vi.stubEnv("TORCHLINK_BFF_BASE_URL", undefined);
      await (await create(disabled, "owner")).archive();
      expect(await states(disabled)).toBeUndefined();
      expect(await events(disabled)).toEqual([]);
      expect(
        (await query('SELECT "archivedAt" FROM bots WHERE id=$1', [disabled])).rows[0].archivedAt,
      ).toBeTruthy();
      vi.stubEnv("TORCHLINK_BFF_BASE_URL", env.TORCHLINK_BFF_BASE_URL);
      const ownerBot = await create(botId, "owner");
      const memberId = randomUUID(),
        adminId = randomUUID();
      const member = await create(memberId, "member");
      expect((await events(botId)).map((x) => x.action)).toEqual(["provision", "approve"]);
      expect((await events(memberId)).map((x) => x.action)).toEqual(["provision"]);
      await expect(member.rotate()).rejects.toThrow("Manager role required");
      for (const action of ["approve", "issue_cert"]) {
        await expect(
          query(
            `INSERT INTO torchling_governance.a_bot_external_outbox
        (event_id,org_id,space_id,host_bot_id,external_bot_id,actor_user_id,actor_role,action,payload_digest)
        SELECT gen_random_uuid(),org_id,space_id,host_bot_id,external_bot_id,actor_user_id,actor_role,$2,payload_digest
        FROM torchling_governance.a_bot_external_outbox WHERE host_bot_id=$1`,
            [memberId, action],
          ),
        ).rejects.toMatchObject({ code: "23514" });
      }
      expect(await consumeTorchLink(worker, randomUUID(), config, signal, logger)).toBe(false);
      await consume();
      expect(calls[0]?.body).toMatchObject({
        externalBotId: botId,
        name: "Assistant",
        role: "Bot",
      });
      expect(calls[1]?.path).toBe("/api/v1/bots?externalBotId=" + botId);
      expect(calls[1]?.key).toBe(calls[0]?.key);
      expect(await states(botId)).toMatchObject({
        sync_state: "pending_approval",
        torchlink_bot_id: "tl-" + botId,
      });
      await consume();
      expect(await states(botId)).toMatchObject({
        sync_state: "active",
        mailbox_address: "bot@example.invalid",
        certificate_fingerprint: "ab".repeat(32),
        certificate_serial: "7A",
        fencing_epoch: 1,
      });
      await consume();
      expect(await states(memberId)).toMatchObject({ sync_state: "pending_approval" });
      expect(calls.at(-1)).toMatchObject({ roles: ["operator"], project: "space:s" + memberId });
      expect(calls[2]).toMatchObject({ roles: ["manager"], project: "space:s" + botId });
      expect(await consume()).toBe(false);
      replay = true;
      await create(adminId, "admin");
      await consume();
      await consume();
      expect(await states(adminId)).toMatchObject({
        sync_state: "active",
        certificate_serial: "7A",
      });
      expect(calls.some((c) => c.path.endsWith("/certificate/issue"))).toBe(false);
      await ownerBot.rotate();
      await consume();
      expect((await states(botId)).certificate_serial).toBe("7B");
      const absent = randomUUID();
      await (await create(absent, "owner")).archive();
      expect((await events(absent)).map((x) => x.status)).toEqual([
        "superseded",
        "superseded",
        "pending",
      ]);
      expect((await states(absent)).sync_state).toBe("revoking");
      await consume();
      expect(await states(absent)).toMatchObject({
        sync_state: "revoked",
        torchlink_bot_id: null,
        fencing_epoch: 1,
        last_receipt_digest: createHash("sha256")
          .update("remote_absent:" + absent)
          .digest("hex"),
      });
      await ownerBot.archive();
      const due = async (id: string) =>
        query(
          `UPDATE torchling_governance.a_bot_external_outbox SET next_attempt_at=now() WHERE host_bot_id=$1 AND status='pending'`,
          [id],
        );
      for (stop of ["pending", "error", "wrong", "stale"] as const) {
        await consume();
        expect((await states(botId)).sync_state).toBe("revoking");
        const row = (await events(botId)).at(-1);
        expect(row.status).toBe("pending");
        const delay = (row.next_attempt_at.getTime() - row.updated_at.getTime()) / 1000;
        const base = 15 * 2 ** (row.attempt_count - 1);
        expect(delay).toBeGreaterThanOrEqual(Math.round(0.85 * base));
        expect(delay).toBeLessThanOrEqual(Math.round(1.15 * base));
        expect(row.max_attempts).toBe(12);
        expect(await consume()).toBe(false);
        await due(botId);
      }
      stop = "confirmed";
      await consume();
      expect(await states(botId)).toMatchObject({
        sync_state: "revoked",
        fencing_epoch: 2,
        last_receipt_digest: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      expect(calls.at(-1)?.path).toBe("/api/v1/bots/tl-" + botId);
      expect(
        new Set(calls.filter((c) => c.path.endsWith("/stop-and-handover")).map((c) => c.key)).size,
      ).toBe(1);
      stop = "pending";
      await member.archive();
      await query(
        `UPDATE torchling_governance.a_bot_external_outbox SET max_attempts=1 WHERE host_bot_id=$1 AND status='pending'`,
        [memberId],
      );
      await consume();
      expect((await events(memberId)).at(-1).status).toBe("dead_letter");
      expect((await states(memberId)).sync_state).toBe("revoking");
      expect(logger.warn).toHaveBeenCalledTimes(1);
      await expect(member.retry()).rejects.toThrow("MANAGER_REQUIRED");
      await query("update member set role='admin' where \"userId\"=$1", ["u" + memberId]);
      expect((await member.retry()).queuedActions).toEqual(["stop_and_handover"]);
      conflicts = true;
      remoteStatus = "revoked";
      pendingChannels = true;
      await consume();
      expect((await states(memberId)).sync_state).toBe("revoking");
      pendingChannels = false;
      pendingResponse = true;
      await due(memberId);
      await consume();
      expect((await states(memberId)).sync_state).toBe("revoking");
      pendingResponse = false;
      await due(memberId);
      await consume();
      expect((await states(memberId)).sync_state).toBe("revoked");

      const failedId = randomUUID();
      const failed = await create(failedId, "owner");
      failProvision = true;
      await consume();
      expect((await states(failedId)).sync_state).toBe("dead_letter");
      expect((await failed.retry()).queuedActions).toEqual(["provision", "approve"]);
      expect((await failed.retry()).idempotent).toBe(true);
      expect((await events(failedId)).map((r) => r.status)).toEqual([
        "superseded",
        "superseded",
        "pending",
        "pending",
      ]);
      failProvision = false;
      remoteStatus = "active";
      await consume();
      mismatch = true;
      await consume();
      expect((await events(failedId)).at(-1).last_error_code).toBe("REMOTE_ID_MISMATCH");
      mismatch = false;
      expect((await failed.retry()).queuedActions).toEqual(["approve"]);
      await consume();
      expect(await states(failedId)).toMatchObject({
        sync_state: "active",
        certificate_fingerprint: "ab".repeat(32),
      });
      expect((await failed.retry()).queuedActions).toEqual([]);
      await failed.rotate();
      await consume();
      expect((await events(failedId)).at(-1)).toMatchObject({
        action: "issue_cert",
        status: "succeeded",
      });
      await failed.archive();
      remoteStatus = "revoked";
      await consume();
      expect((await states(failedId)).sync_state).toBe("revoked");

      const lateId = randomUUID();
      const late = await create(lateId, "admin");
      timeout = true;
      await consume();
      timeout = false;
      expect((await events(lateId))[0]).toMatchObject({
        attempt_count: 1,
        last_error_code: "UPSTREAM_UNAVAILABLE",
      });
      await late.archive();
      await consume();
      const wait = (await events(lateId)).at(-1);
      expect(wait.last_error_code).toBe("PROVISION_SETTLE_WAIT");
      expect(wait.next_attempt_at.getTime() - wait.updated_at.getTime()).toBeGreaterThanOrEqual(
        20000,
      );
      expect((await states(lateId)).sync_state).toBe("revoking");
      bots.set(lateId, { externalBotId: lateId, id: "tl-" + lateId });
      await due(lateId);
      await consume();
      expect(await states(lateId)).toMatchObject({
        sync_state: "revoked",
        torchlink_bot_id: "tl-" + lateId,
      });
      expect(calls.every((c) => c.valid && /^[0-9a-f-]{36}$/.test(c.key))).toBe(true);
      expect(
        JSON.stringify([await events(botId), await states(botId), logger.warn.mock.calls]),
      ).not.toContain("tlb_");
    } finally {
      vi.unstubAllEnvs();
      server.closeAllConnections();
      server.close();
      await prisma.$disconnect();
      await Promise.all([worker.end(), owner.end(), pool.end()]);
    }
  },
  60000,
);

it("discards an unusable connection and preserves the original error", async () => {
  const release = vi.fn();
  const query = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error("claim failed"))
    .mockRejectedValueOnce(new Error("rollback failed"));
  const pool = { connect: async () => ({ query, release }) } as unknown as Parameters<
    typeof consumeTorchLink
  >[0];
  await expect(
    consumeTorchLink(
      pool,
      "org",
      {} as Parameters<typeof consumeTorchLink>[2],
      new AbortController().signal,
      { warn: vi.fn() },
    ),
  ).rejects.toThrow("claim failed");
  expect(query).toHaveBeenLastCalledWith("ROLLBACK");
  expect(release).toHaveBeenCalledWith(true);
});
