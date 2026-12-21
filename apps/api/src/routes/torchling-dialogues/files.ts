import { isUtf8 } from "node:buffer";
export const MAX_BYTES = 10 * 1024 * 1024;
export function identify(bytes: Buffer) {
  if (!bytes.length || bytes.length > MAX_BYTES) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (bytes.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  if (isUtf8(bytes) && !bytes.includes(0)) return "text/plain";
  return "application/octet-stream";
}
export function safeName(name: string | undefined) {
  if (!name) return null;
  let value = "";
  try {
    value = decodeURIComponent(name).trim();
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
  if (
    !value ||
    value.length > 180 ||
    /[\\/:*?"<>|\p{Cc}\p{Cf}]/u.test(value) ||
    value === "." ||
    value === ".."
  )
    return null;
  return value;
}
