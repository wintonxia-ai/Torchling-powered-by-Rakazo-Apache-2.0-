import { ExternalError, revokeRequest } from "@rakazo/contracts/external-ai-org";
import type { Pool, PoolClient } from "@rakazo/db";
import type { Access } from "@rakazo/db/external-ai-org";
import { hash, revokeEpoch, tuple } from "@rakazo/db/external-ai-org";
import { jsonBody } from "./auth.js";

type Active = {
  subject: string;
  epoch: number;
  orgId: string;
  clientId: string;
  version: number;
  stop: AbortController;
};
export class StreamSignals {
  private active = new Set<Active>();
  private listening?: Promise<void>;
  private db?: PoolClient;
  constructor(private pool: Pool) {}
  private fail = () => {
    const db = this.db;
    this.db = undefined;
    this.listening = undefined;
    for (const s of this.active) s.stop.abort(new ExternalError(503, "SERVICE_OFFLINE"));
    if (db) {
      db.off("error", this.fail);
      db.off("end", this.fail);
      db.release(true);
    }
  };
  close() {
    this.fail();
  }
  private async listen() {
    const db = await this.pool.connect();
    this.db = db;
    db.on("error", this.fail);
    db.on("end", this.fail);
    db.on("notification", (event) => {
      try {
        const v = JSON.parse(event.payload ?? "");
        if (event.channel === "a_ext_acl_revoked") this.revoke(v.subject, v.epoch);
        if (event.channel === "a_ext_service_changed") this.changed(v.orgId, v.clientId, v.version);
      } catch {
        this.fail();
      }
    });
    await db.query(
      "SET ROLE rakazo_external_public_gateway; LISTEN a_ext_acl_revoked; LISTEN a_ext_service_changed",
    );
  }
  async register(a: Access) {
    this.listening ??= this.listen().catch((err) => {
      this.fail();
      throw err;
    });
    await this.listening;
    const item = {
      subject: hash(tuple(a.scope)),
      epoch: a.claims.acl_epoch,
      orgId: a.scope.orgId,
      clientId: a.scope.clientId,
      version: a.client.version,
      stop: new AbortController(),
    };
    this.active.add(item);
    return { signal: item.stop.signal, remove: () => this.active.delete(item) };
  }
  changed(org: string, id: string, version: number) {
    for (const s of this.active)
      if (s.orgId === org && s.clientId === id && s.version < version)
        s.stop.abort(new ExternalError(503, "SERVICE_OFFLINE"));
  }
  revoke(subject: string, epoch: number) {
    let count = 0;
    for (const s of this.active)
      if (s.subject === subject && s.epoch < epoch) {
        count++;
        s.stop.abort(new ExternalError(401, "ACL_EPOCH_STALE"));
      }
    return count;
  }
}
export async function revoke(req: Request, a: Access, pool: Pool, signals: StreamSignals) {
  const body = await jsonBody(req, revokeRequest);
  const target = { ...a.scope, extTenantId: body.extTenantId, extUserId: body.extUserId };
  const event = await revokeEpoch(pool, target, body.minAclEpoch, body.terminateActiveStreams);
  return {
    ok: true,
    effectiveMinEpoch: event.epoch,
    abortedStreams: body.terminateActiveStreams ? signals.revoke(event.subject, event.epoch) : 0,
  };
}
