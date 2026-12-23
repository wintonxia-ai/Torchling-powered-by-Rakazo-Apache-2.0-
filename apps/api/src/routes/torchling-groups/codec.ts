import { ciphertextKeyId, decryptText, encryptText } from "@rakazo/db";
import type { Context, Group } from "./model.js";
export function bodyCodec(ctx: Context, g: Group, id: string) {
  const where = {
    table: "group_messages",
    column: "body",
    rowId: id,
    owner: JSON.stringify([ctx.org, ctx.spaceId, g.group_id, g.thread_id]),
  };
  const ring = ctx.ring;
  return {
    async seal(text: string) {
      if (!ring?.encryptWrites) return `\\${text}`;
      const key = await ring.current(ctx.spaceId);
      if (key.spaceId !== ctx.spaceId) throw new Error("Invalid group content key");
      return encryptText(key, where, text);
    },
    async open(value: string) {
      if (value.startsWith("\\")) return value.slice(1);
      const kid = ciphertextKeyId(value);
      const key = kid && (await ring?.byId(kid));
      if (!key || key.spaceId !== ctx.spaceId) throw new Error("Invalid group content key");
      return decryptText(key, where, value);
    },
  };
}
