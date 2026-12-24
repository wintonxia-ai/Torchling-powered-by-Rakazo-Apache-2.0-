import type { PreviewResult } from "@rakazo/contracts";
import type { BomRow, CadBom, CadDiagnosticCode } from "@rakazo/contracts/cad-preview";
import { Button } from "@rakazo/ui-web/components/ui/button";
import { useMemo, useState } from "react";

const TEXT_LIMIT = 262_144;
const unlabeled = "未标注";

function cell(value: string | number | null) {
  return value === null || value === "" ? unlabeled : String(value);
}

function warnText(codes: readonly CadDiagnosticCode[]) {
  return codes.length ? codes.join("、") : unlabeled;
}

function isLabel(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= 160 && value.trim().length > 0
  );
}

export function parseBom(raw: unknown): CadBom {
  if (!raw || typeof raw !== "object") throw Error("BOM 无效");
  const bom = raw as CadBom;
  if (bom.schemaVersion !== 1 || !Array.isArray(bom.rows) || bom.rows.length > 10_000)
    throw Error("BOM 无效");
  const ids = new Set<string>();
  for (const row of bom.rows) {
    if (row?.schemaVersion !== 1 || !isLabel(row.partId) || !isLabel(row.instanceId))
      throw Error("BOM 行无效");
    if (row.parentId !== null && !isLabel(row.parentId)) throw Error("BOM 行无效");
    if (row.partId === row.parentId) throw Error("BOM 行无效");
    if (row.quantity !== null && (!Number.isInteger(row.quantity) || row.quantity < 1))
      throw Error("BOM 数量无效");
    if (ids.has(row.instanceId)) throw Error("BOM 实例重复");
    ids.add(row.instanceId);
  }
  return bom;
}

export function bomFragment(rows: BomRow[]) {
  const lines = rows.map((row) =>
    [
      cell(row.name),
      cell(row.category),
      cell(row.quantity),
      cell(row.material),
      row.basis,
      warnText(row.warnings),
    ].join("\t"),
  );
  const text = ["名称\t类别\t数量\t材质\t依据\t告警", ...lines].join("\n");
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= TEXT_LIMIT) return { text, truncated: false };
  const clipped = new TextDecoder().decode(bytes.subarray(0, TEXT_LIMIT)).replace(/\uFFFD$/, "");
  return { text: clipped, truncated: true };
}

type Props = {
  bom: CadBom;
  emit: (result: PreviewResult) => void;
};

export function BomPanel({ bom, emit }: Props) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const rows = bom.rows;
  const selected = useMemo(() => rows.filter((row) => picked.has(row.instanceId)), [rows, picked]);

  function toggle(id: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="text-heading3">物料清单</h2>
        <span className="text-body-sm text-muted-foreground">
          {bom.unit ? `单位 ${bom.unit}` : "单位未标注"}
        </span>
        <Button
          type="button"
          size="sm"
          disabled={!selected.length}
          onClick={() => {
            const fragment = bomFragment(selected);
            emit({ kind: "text", page: 1, text: fragment.text, truncated: fragment.truncated });
          }}
        >
          将所选行加入草稿
        </Button>
      </div>
      <div className="overflow-auto">
        <table className="w-full text-body-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th>选</th>
              <th>层级</th>
              <th>名称</th>
              <th>类别</th>
              <th>数量</th>
              <th>材质</th>
              <th>依据</th>
              <th>告警</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.instanceId}>
                <td>
                  <input
                    type="checkbox"
                    checked={picked.has(row.instanceId)}
                    onChange={() => toggle(row.instanceId)}
                    aria-label={`选择 ${cell(row.name)}`}
                  />
                </td>
                <td>{row.parentId ?? "根"}</td>
                <td>{cell(row.name)}</td>
                <td>{cell(row.category)}</td>
                <td>{cell(row.quantity)}</td>
                <td>{cell(row.material)}</td>
                <td>{row.basis}</td>
                <td>{warnText(row.warnings)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
