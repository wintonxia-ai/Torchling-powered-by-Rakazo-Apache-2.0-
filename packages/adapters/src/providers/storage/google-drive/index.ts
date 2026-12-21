import { randomUUID } from "node:crypto";
import { deadlineSignal } from "@rakazo/core";
import { z } from "zod";
import type { StorageProvider, StoredFile } from "../../../storage/contracts.js";

const folder = "application/vnd.google-apps.folder";
const file = z.object({
  id: z.string().regex(/^[\w-]+$/),
  name: z.string(),
  mimeType: z.string(),
  size: z.string().optional(),
  parents: z.array(z.string()).optional(),
  trashed: z.boolean().optional(),
  modifiedTime: z.string().optional(),
});
const fields = "id,name,mimeType,size,parents,trashed,modifiedTime";
const exportTypes: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
  "application/vnd.google-apps.drawing": "application/pdf",
};
function entry(f: z.infer<typeof file>): StoredFile {
  return {
    id: f.id,
    name: f.name,
    parent: f.parents?.[0] ?? null,
    folder: f.mimeType === folder,
    media: f.mimeType,
    size: Number(f.size ?? 0),
    modified: f.modifiedTime ?? "",
  };
}

async function send(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, redirect: "error", signal: deadlineSignal(25000) });
  if (!response.ok) throw Error("Storage unavailable");
  return response;
}
function required(value?: string | null) {
  if (!value) throw Error("Missing field");
  return value;
}
export function externalStorage(env: NodeJS.ProcessEnv = process.env): StorageProvider {
  const client_id = env.GOOGLE_DRIVE_CLIENT_ID?.trim() ?? "";
  const client_secret = env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() ?? "";
  const redirect_uri = env.GOOGLE_DRIVE_REDIRECT_URI?.trim() ?? "";
  const test =
    env.NODE_ENV === "test" && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.DRIVE_TEST_ORIGIN ?? "")
      ? env.DRIVE_TEST_ORIGIN
      : undefined;
  const base = test ?? "https://www.googleapis.com";
  const token = async (params: Record<string, string>) => {
    const response = await send((test ?? "https://oauth2.googleapis.com") + "/token", {
      method: "POST",
      body: new URLSearchParams({ client_id, client_secret, ...params }),
    });
    return z
      .object({ access_token: z.string().min(1), refresh_token: z.string().optional() })
      .parse(await response.json());
  };
  const subject = async (access: string) =>
    z.object({ sub: z.string().min(1) }).parse(
      await (
        await send((test ?? "https://openidconnect.googleapis.com") + "/v1/userinfo", {
          headers: { authorization: "Bearer " + access },
        })
      ).json(),
    ).sub;
  const callback = URL.parse(redirect_uri);
  const configured = !!(
    client_id &&
    client_secret &&
    callback &&
    (callback.protocol === "https:" ||
      (callback.protocol === "http:" && ["127.0.0.1", "localhost"].includes(callback.hostname))) &&
    callback.pathname === "/api/v1/torchling/storage/oauth/callback"
  );
  return {
    label: "谷歌云盘",
    configured,
    setup:
      "在 Google Cloud 启用 Google Drive API，创建 Web 应用 OAuth 客户端。复制并登记本环境的回调地址，请部署负责人完成服务端配置。",
    authorization(state, challenge) {
      return (
        (test ?? "https://accounts.google.com") +
        "/o/oauth2/v2/auth?" +
        new URLSearchParams({
          response_type: "code",
          client_id,
          redirect_uri,
          scope: "openid https://www.googleapis.com/auth/drive",
          access_type: "offline",
          prompt: "consent",
          state,
          code_challenge: challenge,
          code_challenge_method: "S256",
        })
      );
    },
    async exchange(code, verifier) {
      const grant = await token({
        code,
        code_verifier: verifier,
        redirect_uri,
        grant_type: "authorization_code",
      });
      return { subject: await subject(grant.access_token), refresh: required(grant.refresh_token) };
    },
    async perform(credentials, op, input, check, root) {
      await check();
      const grant = await token({
        grant_type: "refresh_token",
        refresh_token: credentials.refresh,
      });
      if ((await subject(grant.access_token)) !== credentials.subject)
        throw Error("Binding changed");
      const request = async (
        path: string,
        method = "GET",
        body?: BodyInit,
        media = "application/json",
      ) => {
        await check();
        return send(base + path, {
          method,
          headers: { authorization: "Bearer " + grant.access_token, "content-type": media },
          body,
        });
      };
      const files = "/drive/v3/files";
      const details = async (id: string) =>
        file.parse(
          await (await request(files + "/" + encodeURIComponent(id) + "?fields=" + fields)).json(),
        );
      const boundary = await details(root || "root");
      if (boundary.trashed || boundary.mimeType !== folder) throw Error("Root unavailable");
      const location = async (id: string, allowTrash = false) => {
        const start = await details(id);
        const ancestors: StoredFile[] = [];
        let current = start;
        const seen = new Set<string>();
        while (current.id !== boundary.id) {
          if (
            seen.has(current.id) ||
            current.mimeType === "application/vnd.google-apps.shortcut" ||
            (current.trashed && (!allowTrash || current !== start))
          )
            throw Error("Out of scope");
          seen.add(current.id);
          if (current.mimeType === folder) ancestors.unshift(entry(current));
          current = await details(required(current.parents?.[0]));
        }
        if (ancestors[0]) ancestors[0].parent = null;
        return { start, ancestors };
      };
      const parent = input.parent || boundary.id;
      if (["list", "mkdir", "upload", "move"].includes(op)) {
        const { start, ancestors } = await location(parent);
        if (start.mimeType !== folder) throw Error("Folder required");
        if (op === "list") {
          const keyword = input.q?.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
          const q = [
            input.view === "trash" ? "trashed = true" : "trashed = false",
            "'" + start.id + "' in parents",
            ...(keyword ? ["name contains '" + keyword + "'"] : []),
          ].join(" and ");
          const rows: StoredFile[] = [];
          let next: string | undefined;
          do {
            const args = new URLSearchParams({
              q,
              pageSize: "1000",
              fields: "nextPageToken,files(" + fields + ")",
              ...(next ? { pageToken: next } : {}),
            });
            const page = z
              .object({ files: z.array(file), nextPageToken: z.string().optional() })
              .parse(await (await request(files + "?" + args)).json());
            rows.push(
              ...page.files
                .filter(
                  (f) =>
                    f.parents?.includes(start.id) &&
                    f.mimeType !== "application/vnd.google-apps.shortcut",
                )
                .map((f) => ({ ...entry(f), parent: parent === boundary.id ? null : parent })),
            );
            next = page.nextPageToken;
          } while (next);
          const quota = root
            ? undefined
            : z
                .object({
                  storageQuota: z
                    .object({ limit: z.string().optional(), usage: z.string().optional() })
                    .optional(),
                })
                .parse(await (await request("/drive/v3/about?fields=storageQuota")).json())
                .storageQuota;
          return {
            rows,
            folders: [...ancestors, ...rows.filter((f) => f.folder)],
            used: Number(quota?.usage ?? 0),
            quota: Number(quota?.limit ?? 0),
          };
        }
        const metadata = { name: input.name, parents: [start.id] };
        if (op === "mkdir") {
          required(input.name);
          return {
            id: file.parse(
              await (
                await request(
                  files + "?fields=" + fields,
                  "POST",
                  JSON.stringify({ ...metadata, mimeType: folder }),
                )
              ).json(),
            ).id,
          };
        }
        if (op === "upload") {
          required(input.name);
          if (input.content === undefined) throw Error("Missing content");
          const sep = randomUUID();
          const body = new Blob([
            "--" + sep + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
            JSON.stringify(metadata),
            "\r\n--" +
              sep +
              "\r\nContent-Type: " +
              (input.media ?? "application/octet-stream") +
              "\r\n\r\n",
            Buffer.from(input.content, "base64"),
            "\r\n--" + sep + "--\r\n",
          ]);
          return {
            id: file.parse(
              await (
                await request(
                  "/upload" + files + "?uploadType=multipart&fields=" + fields,
                  "POST",
                  body,
                  "multipart/related; boundary=" + sep,
                )
              ).json(),
            ).id,
          };
        }
        if (ancestors.some((f) => f.id === input.id)) throw Error("Invalid destination");
      }
      const { start } = await location(required(input.id), op === "restore");
      if (start.id === boundary.id) throw Error("Protected root");
      const path = files + "/" + start.id;
      if (op === "read" || op === "thumbnail") {
        const mime = exportTypes[start.mimeType];
        const data = await request(
          path + (mime ? "/export?mimeType=" + encodeURIComponent(mime) : "?alt=media"),
        );
        if (Number(data.headers.get("content-length")) > 16777216) throw Error("File too large");
        const parts: Uint8Array[] = [];
        let total = 0;
        if (data.body)
          for await (const part of data.body) {
            total += part.length;
            if (total > 16777216) throw Error("File too large");
            parts.push(part);
          }
        await check();
        return {
          name: start.name,
          media: mime ?? start.mimeType,
          content: Buffer.concat(parts).toString("base64"),
        };
      }
      if (op === "move")
        await request(
          path +
            "?" +
            new URLSearchParams({
              addParents: parent,
              removeParents: required(start.parents?.[0]),
            }),
          "PATCH",
          "{}",
        );
      else if (op === "rename")
        await request(path, "PATCH", JSON.stringify({ name: required(input.name) }));
      else if (op === "trash" || op === "restore")
        await request(path, "PATCH", JSON.stringify({ trashed: op === "trash" }));
      else throw Error("Unsupported operation");
      return { id: start.id };
    },
  };
}
