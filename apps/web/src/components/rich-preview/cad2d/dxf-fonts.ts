import type { CadAssetId, SandboxTools } from "@rakazo/contracts/cad-preview";

export const FONT_SHARDS = [
  "font-sc-108",
  "font-sc-112",
  "font-sc-113",
  "font-sc-114",
  "font-sc-116",
  "font-sc-117",
  "font-sc-118",
  "font-sc-119",
] as const satisfies readonly CadAssetId[];

const FAMILY = "TorchlingCadSans";
const BYOF_FAMILY = "TorchlingCadByof";
const MAX_FONT = 8 * 1024 * 1024;
const ALLOWED_BYOF = new Set([
  "font/woff2",
  "font/woff",
  "font/ttf",
  "font/otf",
  "application/font-sfnt",
]);

export type FontSession = {
  family: string;
  loaded: string[];
  missingAsset: boolean;
  faces: FontFace[];
};

function magicOk(bytes: Uint8Array) {
  if (bytes.length < 4) return false;
  const tag = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  return tag === "OTTO" || tag === "wOFF" || tag === "wOF2" || (bytes[0] === 0 && bytes[1] === 1);
}

export async function loadCadFonts(
  tools: SandboxTools | undefined,
  signal: AbortSignal,
): Promise<FontSession> {
  const session: FontSession = { family: FAMILY, loaded: [], missingAsset: false, faces: [] };
  if (!tools || typeof FontFace === "undefined") {
    session.missingAsset = true;
    session.family = "sans-serif";
    return session;
  }
  for (const id of FONT_SHARDS) {
    signal.throwIfAborted();
    try {
      const bytes = new Uint8Array(await tools.asset(id, signal));
      if (!bytes.length || bytes.length > MAX_FONT || !magicOk(bytes)) {
        session.missingAsset = true;
        continue;
      }
      const face = new FontFace(FAMILY, bytes);
      await face.load();
      document.fonts.add(face);
      session.faces.push(face);
      session.loaded.push(id);
    } catch {
      session.missingAsset = true;
    }
  }
  if (!session.loaded.length) session.family = "sans-serif";
  return session;
}

export async function loadByof(file: File, session: FontSession, signal: AbortSignal) {
  signal.throwIfAborted();
  if (/\.shx$/i.test(file.name)) throw Error("不支持 SHX 字体");
  if (file.size <= 0 || file.size > MAX_FONT) throw Error("字体超过会话上限");
  if (!/\.(woff2?|ttf|otf)$/i.test(file.name)) throw Error("仅接受开放字体文件");
  if (file.type && !ALLOWED_BYOF.has(file.type)) throw Error("仅接受开放字体文件");
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if (!magicOk(bytes)) throw Error("字体文件头无效");
  const face = new FontFace(BYOF_FAMILY, bytes);
  await face.load();
  document.fonts.add(face);
  session.faces.push(face);
  const families = session.family.split(",").map((item) => item.trim());
  if (!families.includes(BYOF_FAMILY)) {
    session.family = `${BYOF_FAMILY}, ${session.family}`;
  }
}

export function textMissing(text: string, family: string) {
  if (typeof document === "undefined") return false;
  try {
    return !document.fonts.check(`16px ${family}`, text);
  } catch {
    return false;
  }
}

export function releaseFonts(session: FontSession) {
  for (const face of session.faces) {
    try {
      document.fonts.delete(face);
    } catch {
      /* session fonts are best-effort */
    }
  }
  session.faces.length = 0;
}
