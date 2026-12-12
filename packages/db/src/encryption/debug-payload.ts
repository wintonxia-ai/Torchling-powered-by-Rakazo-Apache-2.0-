import { ciphertextKeyId, decryptText, encryptText } from "./content-crypto.js";
import { contentEncryptionOf } from "./content-encryption.js";
type Address = { org: string; uid: string; space: string; attempt: string };
function location(a: Address) {
  return {
    table: "provider_dispatch_events",
    column: "payload_sealed",
    rowId: a.attempt,
    owner: JSON.stringify([a.org, a.uid, a.space]),
  };
}
export async function sealDebugPayload(db: unknown, a: Address, json: string) {
  const ring = contentEncryptionOf(db)?.ring;
  if (!ring) return null;
  return encryptText(await ring.current(a.space), location(a), json);
}
export async function openDebugPayload(db: unknown, a: Address, sealed: string) {
  const ring = contentEncryptionOf(db)?.ring;
  const id = ciphertextKeyId(sealed);
  if (!ring || !id) throw new Error("Debug snapshot key unavailable");
  const key = await ring.byId(id);
  if (key.spaceId !== a.space) throw new Error("Debug snapshot space mismatch");
  return decryptText(key, location(a), sealed);
}
