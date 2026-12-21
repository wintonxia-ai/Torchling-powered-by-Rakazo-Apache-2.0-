import { Button } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import type { PageProps } from "./RichFilePreviewModal";
import type { SheetPage } from "./sheet-page";
export default function SpreadsheetPreviewPane({ blob, zoom }: PageProps) {
  const [data, set] = useState<SheetPage | null>();
  const [sheet, choose] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const active = useRef<Worker | null>(null);
  useEffect(() => {
    const worker = new Worker(new URL("./sheet.worker.ts", import.meta.url), { type: "module" });
    active.current = worker;
    worker.onmessage = (e) => {
      set(e.data);
      viewport.current?.scrollTo(0, 0);
    };
    worker.onerror = () => set(null);
    void blob
      .arrayBuffer()
      .then((bytes) => worker.postMessage({ bytes, sheet: 0, row: 0, col: 0 }, [bytes]))
      .catch(() => set(null));
    return () => worker.terminate();
  }, [blob]);
  function move(sheet: number, row = 0, col = 0) {
    choose(sheet);
    active.current?.postMessage({ sheet, row, col });
  }
  if (!data)
    return (
      <p className="m-auto">{data === null ? "无法读取表格，请下载原件。" : "正在本机计算表格…"}</p>
    );
  const { row, col, totalRows, totalCols } = data;
  return (
    <>
      <div ref={viewport} className="min-h-0 flex-1 overflow-auto">
        <table
          style={{ zoom }}
          className="min-w-full border-separate border-spacing-0 bg-background text-body-sm tabular-nums"
        >
          <thead className="sticky top-0 z-40 bg-card">
            <tr>
              <th className="sticky left-0 z-30 border-b border-r bg-card">#</th>
              {data.columns.map((c) => (
                <th key={c} className="min-w-28 border-b border-r py-2">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.cells.map((line, i) => (
              <tr
                key={i === 0 ? 0 : row + i}
                className={
                  i === 0
                    ? "sticky top-9 z-20 bg-card font-semibold"
                    : "even:bg-muted/50 hover:bg-accent"
                }
              >
                <th
                  className={
                    "sticky left-0 border-b border-r bg-card px-3 text-label text-muted-foreground " +
                    (i === 0 ? "z-30" : "z-10")
                  }
                >
                  {i === 0 ? 1 : row + i + 1}
                </th>
                {line.map(
                  (cell, k) =>
                    cell && (
                      <td
                        key={data.columns[k]}
                        className={
                          "max-w-96 border-b border-r px-3 py-2 wrap-anywhere " +
                          (cell.numeric ? "text-right" : "text-left")
                        }
                        colSpan={cell.cols}
                        rowSpan={cell.rows}
                      >
                        {cell.value}
                      </td>
                    ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t bg-dialog p-2 text-label">
        <div className="flex flex-1 gap-2 overflow-x-auto">
          {data.names.map((name, i) => (
            <Button
              key={name}
              variant={sheet === i ? "secondary" : "ghost"}
              aria-pressed={sheet === i}
              size="sm"
              onClick={() => move(i)}
            >
              {name}
            </Button>
          ))}
        </div>
        {totalCols > 50 && (
          <>
            <Button
              size="xs"
              disabled={!col}
              variant="ghost"
              onClick={() => move(sheet, row, col - 50)}
            >
              前 50 列
            </Button>
            <Button
              size="xs"
              disabled={col + 50 >= totalCols}
              variant="ghost"
              onClick={() => move(sheet, row, col + 50)}
            >
              后 50 列
            </Button>
          </>
        )}
        <Button
          size="xs"
          disabled={!row}
          variant="ghost"
          onClick={() => move(sheet, row - 100, col)}
        >
          上一页
        </Button>
        {data.cells.length > 1 ? (
          <span>
            第 {row + 2}–{row + data.cells.length} 行，共 {totalRows} 行
          </span>
        ) : (
          <span>共 {totalRows} 行</span>
        )}
        <Button
          size="xs"
          disabled={row + 101 >= totalRows}
          variant="ghost"
          onClick={() => move(sheet, row + 100, col)}
        >
          下一页
        </Button>
      </div>
    </>
  );
}
