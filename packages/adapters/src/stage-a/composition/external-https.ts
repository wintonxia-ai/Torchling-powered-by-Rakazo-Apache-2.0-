import type { KeyObject } from "node:crypto";
import { createHash, randomUUID, sign } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import {
  ipVersion,
  isCloudMetadataAddress,
  isCloudMetadataHost,
  isInternalHostname,
  isNonPublicAddress,
} from "@rakazo/contracts";
import type { ExternalClaims } from "@rakazo/contracts/external-ai-org";
import { ExternalError } from "@rakazo/contracts/external-ai-org";
import { withAbort } from "@rakazo/core";
export type Signer = { kid: string; key: KeyObject };
const deny = () => new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
export function allowedUrl(value: string, hosts: string[]) {
  const u = new URL(value);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.hash ||
    u.port ||
    ipVersion(u.hostname) ||
    isInternalHostname(u.hostname) ||
    isCloudMetadataHost(u.hostname) ||
    !hosts.includes(u.hostname)
  )
    throw deny();
  return u;
}
export function publicAddress(addresses: { address: string }[]) {
  if (
    !addresses.length ||
    addresses.some((v) => isNonPublicAddress(v.address) || isCloudMetadataAddress(v.address))
  )
    throw deny();
  return addresses[0]?.address;
}
export function signatureBytes(
  path: string,
  timestamp: string,
  key: string,
  body: Uint8Array | string,
) {
  return Buffer.from(
    ["POST", path, timestamp, key, createHash("sha256").update(body).digest("hex")].join("\n"),
  );
}
// Connect to the checked IP directly. TLS and Host still name the original server.
export async function pinned(
  url: URL,
  signal: AbortSignal,
  max: number,
  headers: Record<string, string>,
  body?: string,
  onStatus?: (status: number) => void,
) {
  const answers = await withAbort(lookup(url.hostname, { all: true }), signal);
  const address = publicAddress(answers);
  if (!address) throw deny();
  return new Promise<Buffer>((resolve, reject) => {
    const req = request(
      {
        hostname: address,
        port: 443,
        path: url.pathname + url.search,
        servername: url.hostname,
        agent: false,
        rejectUnauthorized: true,
        headers: { ...headers, Host: url.hostname },
        method: body === undefined ? "GET" : "POST",
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (onStatus) {
          onStatus(status);
          res.destroy();
          resolve(Buffer.alloc(0));
          return;
        }
        if (status < 200 || status >= 300) {
          res.destroy();
          reject(
            status === 401
              ? new ExternalError(401, "ACL_EPOCH_STALE")
              : new ExternalError(502, "TOOL_FAILED"),
          );
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > max) {
            res.destroy();
            reject(new ExternalError(413, "BODY_TOO_LARGE"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
export function toolHeaders(
  claims: Pick<ExternalClaims, "sub" | "tenant" | "acl_epoch" | "role">,
  signer: Signer,
  trace: string,
) {
  const iat = Math.floor(Date.now() / 1000);
  if (signer.key.asymmetricKeyType !== "ed25519") throw new ExternalError(503, "SERVICE_OFFLINE");
  const payload =
    encode({ alg: "EdDSA", typ: "JWT", kid: signer.kid }) +
    "." +
    encode({
      iss: "torchling",
      aud: "nexusone:tools",
      iat,
      exp: iat + 60,
      jti: randomUUID(),
      sub: claims.sub,
      tenant: claims.tenant,
      acl_epoch: claims.acl_epoch,
      role: claims.role,
    });
  return {
    Authorization:
      "Bearer " +
      payload +
      "." +
      sign(null, Buffer.from(payload), signer.key).toString("base64url"),
    "X-Ext-Tenant-Id": claims.tenant,
    "X-Ext-User-Id": claims.sub,
    "X-Ext-Acl-Epoch": String(claims.acl_epoch),
    "X-Ext-Role": claims.role,
    "X-Trace-Id": trace,
    "Content-Type": "application/json",
  };
}
