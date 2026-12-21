import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const manifests = [
  [
    "合同样本.docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "c9e0e0051331a28373d3c8303fb2cdf61c314db1354866e57605e94db1c819f4",
  ],
  [
    "预算明细.xlsx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "3e98373832081edcb82f521e53b8cc59414a6343f60266b5502a74308f660fdc",
  ],
  [
    "交付报告.pdf",
    "application/pdf",
    "60bb82e96f89a48e258c70bf51d96c866d262a0c6d4ae386410662a219429178",
  ],
  [
    "架构评审.pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "7f90cd441270e23557a377b2d14f380fe7d333673103b2ab0750b9708694aed2",
  ],
  ["功能演示.mp4", "video/mp4", "5e5fe275478f39a21029ad51fefd6ff512d97fbe658477c5a6df2d4c8a62a374"],
];

export async function showcaseAssets(owner, org, userId, uuid) {
  const root = process.argv
    .find((arg) => arg.startsWith("--media-dir="))
    ?.slice("--media-dir=".length);
  if (!root) throw new Error("需要指定本地演示资料目录");
  const files = await Promise.all(
    manifests.map(async ([name, media, hash]) => {
      const data = await readFile(join(root, name));
      if (createHash("sha256").update(data).digest("hex") !== hash)
        throw new Error("演示资料校验失败");
      return { name, media, data, hash };
    }),
  );
  const studio = new URL(
    "../../../../../yansheng/governance/organization/seed-studio.sql",
    import.meta.url,
  );
  await owner.query(
    "SELECT set_config('torchling.demo_org',$1,false),set_config('torchling.demo_owner',$2,false)",
    [org, userId],
  );
  await owner.query(await readFile(studio, "utf8"));
  const disk = uuid("release-media");
  const title = "产品交付资料示例";
  await owner.query("BEGIN");
  try {
    await owner.query("SET LOCAL lock_timeout = '3s'");
    await owner.query(
      "INSERT INTO torchling_governance.file_spaces(id,org,kind,name) VALUES($1,$2,'company',$3) ON CONFLICT(id) DO NOTHING",
      [disk, org, title],
    );
    const result = await owner.query(
      "SELECT quota-(SELECT coalesce(sum(octet_length(content)),0) FROM torchling_governance.space_entries WHERE space_id=$1) AS remaining FROM torchling_governance.file_spaces WHERE id=$1 AND org=$2 AND name=$3 AND kind='company' FOR UPDATE",
      [disk, org, title],
    );
    if (result.rowCount !== 1) throw new Error("请核实演示微盘归属和名称");
    let remaining = Number(result.rows[0].remaining);
    let inserted = 0;
    for (const { name, media, data, hash } of files) {
      const id = uuid("release-media/" + name);
      const { rowCount } = await owner.query(
        "INSERT INTO torchling_governance.space_entries(id,space_id,name,folder,content,media,created_by) VALUES($1,$2,$3,false,$4,$5,$6) ON CONFLICT(id) DO NOTHING",
        [id, disk, name, data, media, userId],
      );
      if (rowCount) {
        remaining -= data.length;
        if (remaining < 0) throw new Error("微盘容量不足");
        inserted++;
      } else {
        const match = await owner.query(
          "SELECT 1 FROM torchling_governance.space_entries WHERE id=$1 AND space_id=$2 AND name=$3 AND parent_id IS NULL AND trashed IS NULL AND created_by=$4 AND media=$5 AND encode(sha256(content),'hex')=$6",
          [id, disk, name, userId, media, hash],
        );
        if (!match.rowCount) throw new Error("原演示资料发生变化，已停止写入");
      }
    }
    await owner.query("COMMIT");
    return { media: files.length, inserted };
  } catch (error) {
    await owner.query("ROLLBACK");
    throw error;
  }
}
