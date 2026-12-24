import type { KeyObject } from "node:crypto";
import { createPrivateKey, createPublicKey } from "node:crypto";
import type { ExternalClient } from "@rakazo/contracts/external-ai-org";
import { externalId } from "@rakazo/contracts/external-ai-org";
import { z } from "zod";
import type { Signer } from "../composition/external-https.js";

const ring = z.strictObject({
  activeKid: externalId,
  nextKid: externalId.optional(),
  keys: z.array(z.strictObject({ kid: externalId, publicKey: z.string().max(1024) })).min(1),
});
const settings = z.array(ring.extend({ clientId: externalId })).min(1);
const invalid = () => new Error("Invalid external key configuration");

function edPublic(pem: string) {
  if (!pem.startsWith("-----BEGIN PUBLIC KEY-----")) throw invalid();
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== "ed25519") throw invalid();
  return key;
}

function publicRing({ activeKid, nextKid, keys }: z.infer<typeof ring>) {
  const byId = new Map<string, KeyObject>();
  for (const { kid, publicKey } of keys) {
    if (byId.has(kid)) throw invalid();
    byId.set(kid, edPublic(publicKey));
  }
  const active = byId.get(activeKid);
  if (!active || activeKid === nextKid || (nextKid && !byId.has(nextKid))) throw invalid();
  const kids = [activeKid, ...[...byId.keys()].filter((k) => k !== activeKid)];
  return { active, kids, byId };
}

// Only the active private key is loaded. The other entries are public, including grace keys.
export function externalSigner(env: NodeJS.ProcessEnv): Signer | undefined {
  const {
    EXTERNAL_AI_SIGNING_KEY: pem,
    EXTERNAL_AI_SIGNING_KID: kid,
    EXTERNAL_AI_SIGNING_RING: raw,
  } = env;
  if (!pem || (!kid && raw === undefined)) return;
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "ed25519") throw invalid();
    if (raw === undefined) return { kid: externalId.parse(kid), key };
    const config = ring.parse(JSON.parse(raw));
    const { active } = publicRing(config);
    if ((kid !== undefined && kid !== config.activeKid) || !active.equals(createPublicKey(key)))
      throw invalid();
    return { kid: config.activeKid, key };
  } catch {
    throw invalid();
  }
}

export type ClientVerification = ReturnType<typeof clientVerification>;
export function clientVerification(raw?: string) {
  const clients = new Map<string, ReturnType<typeof publicRing>>();
  const owner = new Map<string, string>();
  try {
    if (raw !== undefined)
      for (const config of settings.parse(JSON.parse(raw))) {
        if (clients.has(config.clientId)) throw invalid();
        const entry = publicRing(config);
        clients.set(config.clientId, entry);
        for (const kid of entry.kids) {
          if (owner.has(kid)) throw invalid();
          owner.set(kid, config.clientId);
        }
      }
  } catch {
    throw invalid();
  }
  // A configured ring replaces the database key so retiring it cannot silently re-enable it.
  return {
    eventClient(kid: string) {
      if (raw === undefined) return;
      const id = owner.get(kid);
      if (!id) throw invalid();
      return id;
    },
    kids(client: ExternalClient) {
      return raw === undefined ? [client.keyId] : (clients.get(client.clientId)?.kids ?? []);
    },
    key(client: ExternalClient, kid: string) {
      if (raw === undefined) return kid === client.keyId ? edPublic(client.publicKey) : undefined;
      return clients.get(client.clientId)?.byId.get(kid);
    },
  };
}
