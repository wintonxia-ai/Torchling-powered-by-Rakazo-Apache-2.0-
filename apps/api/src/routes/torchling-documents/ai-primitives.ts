import { extractSpaceFileExcerpt, registerSpaceReader } from "@rakazo/adapters";
import { registerDocRunService, runSandbox } from "@rakazo/adapters/doc-engine";
import type { DocToolName } from "@rakazo/contracts/doc-engine";
import { docInputs, documentAnchor } from "@rakazo/contracts/doc-engine";
import type { DocActor, Locked } from "@rakazo/db/doc-engine";
import {
  applyPatch,
  applyTextOps,
  audit,
  authorize,
  blocked,
  checkBase,
  DocError,
  engineTx,
  lockDocument,
  outline,
  patchPlan,
  propose,
  readRevision,
  rejectPatch,
  requireDoc,
  revisionForAi,
  textSpan,
} from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import { z } from "zod";
import type { Docs } from "./acl-and-tickets.js";
import { docId, docs, jsonBody, session } from "./acl-and-tickets.js";
import { immutable, readBytes, textFile } from "./revisions-and-stream.js";
import { checkBotDocument } from "./space-documents.js";

const paths: Record<DocToolName, string> = {
  doc_outline: "outline",
  doc_read_range: "read-range",
  doc_propose_patch: "propose-patch",
  doc_apply_patch: "apply-patch",
  doc_diff_revisions: "diff-revisions",
};
export async function executePrimitive(
  d: Docs,
  a: DocActor,
  id: string,
  name: DocToolName,
  input: unknown,
  runSpace?: string,
) {
  requireDoc(d.org === a.org);
  const lock = async <T>(work: (doc: Locked) => Promise<T>) => {
    // Standalone native uploads keep their source policy. Release the DOC
    // transaction before acquiring the disk lock for the two-subject path.
    const result = await engineTx(d.pool, a.org, async (tx) => {
      const doc = await lockDocument(tx, a, id);
      if (doc.asset.owner_kind === "private_disk") requireDoc(!a.conversationId);
      if (
        a.actorType === "bot" &&
        (doc.asset.source_file_space_id || doc.asset.source_kind === "file_space_entry")
      )
        return { disk: true as const };
      return { disk: false as const, value: await work(doc) };
    });
    if (!result.disk) return result.value;
    requireDoc(runSpace);
    return checkBotDocument(d, a, runSpace, id, work);
  };
  try {
    if (
      name === "doc_apply_patch" &&
      typeof input === "object" &&
      input &&
      "mode" in input &&
      input.mode === "human_accept"
    )
      requireDoc(a.actorType === "human" && !a.runId, "HUMAN_ONLY_ACTION");
    requireDoc(!a.recalled?.(), "MESSAGE_RECALLED", 409);
    if (name === "doc_propose_patch")
      return await lock((doc) => propose(doc, docInputs.doc_propose_patch.parse(input)));
    if (name === "doc_apply_patch") {
      const v = docInputs.doc_apply_patch.parse(input);
      const { asset, ops, old } = await lock(async (doc) => ({
        asset: doc.asset,
        ops: await patchPlan(doc, v, d.directPolicy),
        old: await readRevision(doc, v.baseRevisionId),
      }));
      requireDoc(
        textFile.test(asset.ext) &&
          !/^(native|tldoc|torchdoc|torchling|xlsx|docx|pptx)$/i.test(asset.ext),
        "UNSUPPORTED_FORMAT",
        415,
      );
      const next = applyTextOps((await readBytes(d, old)).toString(), ops);
      return await immutable(d, asset, Buffer.from(next), (p) =>
        lock((doc) => applyPatch(doc, v, ops, p, d.directPolicy)),
      );
    }
    const envelope = { ok: true, docId: id, untrustedContent: true };
    if (name === "doc_diff_revisions") {
      const v = docInputs.doc_diff_revisions.parse(input);
      const { before, after, asset } = await lock(async (doc) => ({
        before: await revisionForAi(doc, v.fromRevisionId),
        after: await revisionForAi(doc, v.toRevisionId),
        asset: doc.asset,
      }));
      requireDoc(textFile.test(asset.ext), "UNSUPPORTED_FORMAT", 415);
      const left = (await readBytes(d, before)).toString().split("\n"),
        right = (await readBytes(d, after)).toString().split("\n");
      const changes = [];
      for (let i = 0; i < Math.max(left.length, right.length); i++) {
        if (left[i] !== right[i])
          changes.push({ line: i + 1, beforeText: left[i] ?? "", afterText: right[i] ?? "" });
        if (changes.length >= 1000) break;
      }
      await lock(async (doc) => {
        await authorize(doc);
        await audit(doc.tx, a, id, "ai_read_range", after.id);
      });
      return {
        ...envelope,
        ...v,
        changes,
        fromRevisionNo: before.revision_no,
        toRevisionNo: after.revision_no,
        hunks: changes.map(({ line, beforeText, afterText }) => ({
          anchor: { kind: "text_lines", startLine: line, endLine: line },
          removed: line <= left.length ? [beforeText] : [],
          added: line <= right.length ? [afterText] : [],
        })),
      };
    }
    const range = name === "doc_read_range" ? docInputs.doc_read_range.parse(input) : undefined;
    const revisionId = range ? range.revisionId : docInputs.doc_outline.parse(input).revisionId;
    const { asset, rev } = await lock(async (doc) => ({
      asset: doc.asset,
      rev: await revisionForAi(doc, revisionId),
    }));
    const bytes = await readBytes(d, rev);
    const limit = range?.maxChars ?? 16000;
    let result: Record<string, unknown>;
    if (textFile.test(asset.ext)) {
      const value = bytes.toString();
      if (range) {
        const [start, end] = textSpan(value, range.anchor);
        result = {
          anchor: range.anchor,
          clippedOutOfRange: true,
          text: value.slice(start, Math.min(end, start + limit)),
        };
      } else result = { headings: outline(value), lineCount: value.split("\n").length };
    } else {
      const request = Buffer.concat([Buffer.from(`${JSON.stringify(range ?? {})}\n`), bytes]);
      const response = await runSandbox(range ? "range" : "outline", asset.ext, request);
      result = range
        ? {
            anchor: range.anchor,
            text: response.toString().slice(0, limit),
            clippedOutOfRange: true,
          }
        : { outline: JSON.parse(response.toString()) };
    }
    await lock(async (doc) => {
      await authorize(doc);
      requireDoc(!a.recalled?.(), "MESSAGE_RECALLED", 409);
      await audit(doc.tx, a, id, range ? "ai_read_range" : "ai_outline", rev.id);
    });
    return { ...envelope, revisionId: rev.id, format: asset.ext, ...result };
  } catch (e) {
    if (e instanceof DocError) {
      if (["HUMAN_ONLY_ACTION", "BOT_DIRECT_WRITE_DENIED"].includes(e.code))
        await blocked(d.pool, a, id, e.code);
      if (e.code === "MESSAGE_RECALLED")
        await lock(async (doc) => {
          await authorize(doc);
          await audit(doc.tx, a, id, "run_aborted_message_recalled");
        });
    }
    throw e;
  }
}

const assistInput = z.strictObject({
  action: z.enum(["summarize", "check", "rewrite", "annotate"]),
  anchor: documentAnchor,
  baseRevisionId: z.uuid(),
  baseEtag: z.string().min(8).max(128),
});
async function assist(d: Docs, a: DocActor, id: string, input: unknown) {
  const v = assistInput.parse(input);
  const validate = () =>
    engineTx(d.pool, a.org, async (tx) => {
      const doc = await lockDocument(tx, a, id);
      await authorize(doc, v.action === "rewrite" || v.action === "annotate" ? "comment" : "read");
      await checkBase(doc, v);
    });
  await validate();
  const range = await executePrimitive(d, a, id, "doc_read_range", {
    revisionId: v.baseRevisionId,
    anchor: v.anchor,
    maxChars: 8001,
  });
  requireDoc(
    "text" in range && typeof range.text === "string" && range.text.trim().length > 0,
    "INVALID_RANGE",
    400,
  );
  const selected = range.text;
  requireDoc(selected.length <= 8000, "SELECTION_TOO_LARGE", 413);
  await validate();
  const compact = selected.trim().replace(/[ \t]+/g, " ");
  const excerpt = compact.slice(0, 240) + (compact.length > 240 ? "…" : "");
  const meta = {
    ok: true,
    action: v.action,
    untrustedContent: true,
    mainRevisionMutated: false,
    offline: true,
    revisionId: v.baseRevisionId,
    anchor: v.anchor,
  };
  if (v.action === "rewrite") {
    const afterText = compact
      .replace(/([，。！？；])\1+/gu, "$1")
      .replace(/非常非常/g, "非常")
      .replace(/进行一个/g, "进行");
    const changed =
      afterText === selected
        ? /^[\p{L}\p{N}][^。！？.!?\n]*$/u.test(compact)
          ? compact + (/[\p{Script=Han}]/u.test(compact) ? "。" : ".")
          : compact
        : afterText;
    if (changed === selected) return { ...meta, text: "未发现适合自动改写的内容，请人工复核。" };
    return {
      ...meta,
      text: changed,
      proposal: {
        baseRevisionId: v.baseRevisionId,
        baseEtag: v.baseEtag,
        rationale: "整理选区空白、重复表达或句末标点，请核对后再采用。",
        ops: [{ op: "replace_range", anchor: v.anchor, beforeText: selected, afterText: changed }],
      },
    };
  }
  if (v.action === "annotate")
    return { ...meta, text: `请核对这段内容的准确性和依据。\n「${excerpt}」` };
  if (v.action === "check") {
    const issues: string[] = [];
    if (/[ \t]{2,}/.test(selected)) issues.push("存在连续空白");
    if (/([，。！？；])\1+|非常非常/u.test(selected)) issues.push("存在重复标点或表达");
    if (/(?:TODO|FIXME|待补充)/i.test(selected)) issues.push("存在待补充内容");
    return {
      ...meta,
      issues,
      text: issues.join("、") || "未发现明显的空白、重复标点或待补充标记。",
    };
  }
  const points = compact
    .split(/(?<=[。！？.!?])\s*|\n+/u)
    .filter(Boolean)
    .slice(0, 3)
    .map((s) => s.slice(0, 180));
  return { ...meta, points, text: points.join("\n") };
}
export function mountAi(app: Hono, d: Docs) {
  app.post(`${docs}/:docId/ai/assist`, async (c) =>
    c.json(await assist(d, await session(c, d), docId(c), await jsonBody(c))),
  );
  app.get(`${docs}/:docId/patches`, async (c) => {
    const a = await session(c, d),
      id = docId(c);
    const status = z
      .enum(["proposed", "accepted", "rejected", "superseded", "expired"])
      .optional()
      .parse(c.req.query("status"));
    const patches = await engineTx(d.pool, a.org, async (tx) => {
      await authorize(await lockDocument(tx, a, id));
      return (
        await tx.query(
          `select id as "patchId",base_revision_id as "baseRevisionId",base_etag as "baseEtag",ops_json as ops,rationale,status,applied_revision_id as "appliedRevisionId"
 from a_doc_ai_patches where org=$1 and doc_id=$2 and conversation_id is not distinct from $3 and status<>'purged_expired' and ($4::text is null or status=$4) order by created_at desc,id`,
          [a.org, id, a.conversationId, status],
        )
      ).rows;
    });
    return c.json({ ok: true, patches });
  });

  for (const name of Object.keys(paths) as DocToolName[]) {
    app.post(`${docs}/:docId/ai/${paths[name]}`, async (c) =>
      c.json(await executePrimitive(d, await session(c, d), docId(c), name, await jsonBody(c))),
    );
  }
  app.post(`${docs}/:docId/patches/:patchId/reject`, async (c) => {
    const a = await session(c, d),
      id = docId(c),
      patch = z.uuid().parse(c.req.param("patchId"));
    return c.json(
      await engineTx(d.pool, a.org, async (tx) =>
        rejectPatch(await lockDocument(tx, a, id), patch),
      ),
    );
  });
  const runActor = async (
    ctx: Parameters<NonNullable<Docs["resolveRun"]>>[0],
  ): Promise<DocActor> => {
    requireDoc(d.resolveRun, "RUN_BINDING_REQUIRED");
    const binding = await d.resolveRun(ctx);
    requireDoc(
      binding.org === d.org &&
        binding.userId === ctx.run.userId &&
        binding.botId === ctx.bot.id &&
        binding.runId === ctx.runId &&
        binding.attemptId === ctx.attempt.id,
      "RUN_BINDING_REQUIRED",
    );
    return {
      ...binding,
      actorType: "bot",
      recalled: () =>
        !!binding.recalled?.() ||
        ctx.abortController.signal.aborted ||
        ctx.runtimeAbortController.signal.aborted,
    };
  };
  const release = registerDocRunService(async (ctx, name, id, input) => {
    try {
      return await executePrimitive(d, await runActor(ctx), id, name, input, ctx.run.spaceId);
    } catch (e) {
      if (e instanceof DocError) return { ok: false, code: e.code, status: e.status };
      throw e;
    }
  });
  const unbind = registerSpaceReader(async (ctx, ref) => {
    const a = await runActor(ctx);
    const officeReadable = /^(?:docx|xlsx|pptx)$/i;
    const check = (deliver: boolean) =>
      checkBotDocument(d, a, ctx.run.spaceId, ref.documentId, async (doc) => {
        const asset = doc.asset;
        requireDoc(
          !a.recalled?.() &&
            asset.source_file_space_id === ref.space &&
            "legacy_ref" in asset &&
            asset.legacy_ref === ref.entry &&
            asset.current_revision_id === ref.revisionId &&
            (textFile.test(asset.ext) || officeReadable.test(asset.ext)),
        );
        const rev = await revisionForAi(doc, ref.revisionId);
        if (deliver) await audit(doc.tx, a, ref.documentId, "ai_read_range", rev.id);
        return { asset, rev };
      });
    const { asset, rev } = await check(false);
    const size = Number(rev.size_bytes);
    if (officeReadable.test(asset.ext)) {
      const bytes = await readBytes(d, rev, 0, size);
      const latest = await check(true);
      requireDoc(latest.rev.content_sha256 === rev.content_sha256 && !a.recalled?.());
      const extracted = extractSpaceFileExcerpt(
        asset.file_name,
        asset.detected_mime,
        bytes,
        ref.offset,
      );
      return {
        excerpt: extracted.excerpt ?? "",
        size,
        media: "text/plain",
        ...(extracted.nextOffset !== undefined ? { nextOffset: extracted.nextOffset } : {}),
      };
    }
    requireDoc(ref.offset < size);
    const bytes = await readBytes(d, rev, ref.offset, Math.min(12000, size - ref.offset));
    const latest = await check(true);
    requireDoc(latest.rev.content_sha256 === rev.content_sha256 && !a.recalled?.());
    const excerpt = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes, {
      stream: ref.offset + bytes.length < size,
    });
    const end = ref.offset + Buffer.byteLength(excerpt);
    return { excerpt, size, media: "text/plain", ...(end < size ? { nextOffset: end } : {}) };
  });
  return () => {
    unbind();
    release();
  };
}
