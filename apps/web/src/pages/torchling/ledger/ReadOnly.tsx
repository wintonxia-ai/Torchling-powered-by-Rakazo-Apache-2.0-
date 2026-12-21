import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useRoster, useStudio } from "../org/studio";
import type { FileItem, Scope, Team } from "./api";
import { files, keys, readFile, useLinks, useMounts, useRead } from "./api";
import { parseCsv } from "./rows";

export function Preview({ text, csv }: { text: string; csv: boolean }) {
  const [index, set] = useState(0);
  const result = useMemo(() => {
    if (!csv) return null;
    try {
      return parseCsv(text);
    } catch {
      return [];
    }
  }, [text, csv]);
  if (result && !result.length) return <p role="alert">无法解析表格，请核对文件。</p>;
  const size = csv ? 12 : 1200;
  const count = Math.max(1, Math.ceil((result ? result.length - 1 : text.length) / size));
  const page = Math.min(index, count - 1);
  return (
    <div className="min-w-0 space-y-2">
      {result ? (
        <div className="max-h-64 max-w-full overflow-auto">
          <table className="w-full text-start text-body-sm tabular-nums">
            <thead className="sticky top-0 bg-muted">
              <tr>
                {result[0]?.map((name, i) => (
                  <th key={name + i} className="whitespace-nowrap px-3 py-2 text-start font-medium">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.slice(1 + page * size, 1 + (page + 1) * size).map((row, i) => (
                <tr key={String(page * size + i)} className="border-b">
                  {row.map((cell, j) => (
                    <td key={String(j)} className="max-w-72 truncate px-3 py-2" title={cell}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-sans">
          {text.slice(page * size, (page + 1) * size)}
        </pre>
      )}
      {count > 1 && (
        <div className="flex items-center gap-3 text-body-sm">
          <Button size="sm" variant="ghost" disabled={!page} onClick={() => set(page - 1)}>
            上一页
          </Button>
          {page + 1} / {count}
          <Button
            size="sm"
            variant="ghost"
            disabled={page + 1 >= count}
            onClick={() => set(page + 1)}
          >
            下一页
          </Button>
        </div>
      )}
    </div>
  );
}
function OpenFile({ ctx, space, file }: { ctx: Scope; space: string; file: FileItem }) {
  const csv = /\.csv$/i.test(file.name);
  const enabled =
    (csv || /\.(md|txt|json)$/i.test(file.name) || file.media?.startsWith("text/") === true) &&
    file.size <= 16777216;
  const read = useQuery({
    queryKey: [...keys(ctx), "mounted", space, file.id, file.modified],
    gcTime: 0,
    retry: false,
    enabled,
    queryFn: ({ signal }) => readFile(space, file.id, signal),
  });
  if (!enabled)
    return (
      <p>
        只读原件 · {file.name} · {Math.ceil(file.size / 1024)} KiB，暂不支持在线文本预览。
      </p>
    );
  if (read.error) return <p role="alert">文件暂不可读，请重新核对权限和格式。</p>;
  return read.data === undefined ? <p>正在读取文件…</p> : <Preview text={read.data} csv={csv} />;
}
export function Drive({
  ctx,
  space,
  zone = "ledgers",
  fixed = false,
}: {
  ctx: Scope;
  space: string;
  zone?: "ledgers" | "finalized";
  fixed?: boolean;
}) {
  const [dir, setDir] = useState(zone);
  const [id, pick] = useState("");
  const root = useRead<{ rows: FileItem[] }>(ctx, files(space));
  const folders =
    root.data?.rows.filter(
      (f) => f.folder && !f.parent && f.active && (f.name === "ledgers" || f.name === "finalized"),
    ) ?? [];
  const folder = folders.find((f) => f.name === dir);
  const listing = useRead<{ rows: FileItem[] }>(
    ctx,
    files(space, folder?.id),
    !!folder && !root.error,
  );
  const rows =
    listing.data?.rows.filter((f) => !f.folder && f.active && f.parent === folder?.id) ?? [];
  const file = rows.find((f) => f.id === id) ?? rows[0];
  if (root.error) return <p role="alert">{root.error.message}</p>;
  return (
    <div className="min-w-0 space-y-3">
      {!fixed && (
        <div className="flex flex-wrap gap-2">
          {folders.map((f) => (
            <Button
              key={f.id}
              size="sm"
              variant={dir === f.name ? "secondary" : "ghost"}
              aria-pressed={dir === f.name}
              onClick={() => {
                setDir(f.name === "ledgers" ? "ledgers" : "finalized");
                pick("");
              }}
            >
              {f.name === "ledgers" ? "台账区" : "定稿与凭证区"}
            </Button>
          ))}
        </div>
      )}
      {listing.error ? (
        <p role="alert">{listing.error.message}</p>
      ) : root.isPending || (folder && listing.isPending) ? (
        <p>正在读取目录…</p>
      ) : !file ? (
        <p className="text-muted-foreground">本区暂无可读文件</p>
      ) : (
        <>
          <div className="flex max-h-32 flex-wrap gap-2 overflow-auto">
            {rows.map((f) => (
              <button
                type="button"
                key={f.id}
                className="break-all text-start text-body-sm hover:underline aria-pressed:text-link"
                aria-pressed={f.id === file.id}
                onClick={() => pick(f.id)}
              >
                {f.name}
              </button>
            ))}
          </div>
          <OpenFile key={file.id} ctx={ctx} space={space} file={file} />
        </>
      )}
    </div>
  );
}
export function MountedLedgers({ ctx, focus }: { ctx: Team; focus?: string | null }) {
  const links = useLinks(ctx);
  const catalog = useMounts(ctx, !!links.data?.items.length && !links.error);
  const [active, choose] = useState(focus);
  const [open, toggle] = useState(!!focus);
  if (links.error || !links.data?.items.length) return null;
  if (catalog.error) return <p role="alert">只读台账暂不可用，请刷新空间权限。</p>;
  const visible = links.data.items.filter((l) =>
    catalog.data?.some((m) => m.id === l.sourceFileSpaceId),
  );
  const current = visible.find((l) => l.publicBotId === active) ?? visible[0];
  if (!current) return null;
  return (
    <section
      aria-label="公共 Bot 只读台账"
      className="max-h-[55vh] min-w-0 shrink-0 overflow-auto border-t px-5 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="font-medium hover:text-link"
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          {open ? "▾" : "▸"} 来自编入公共 Bot 的只读台账（{visible.length}）
        </button>
        <span className="text-body-sm text-muted-foreground">仅只读 · 不可修改或删除</span>
      </div>
      {open && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-4">
            {visible.map((l) => (
              <button
                type="button"
                key={l.publicBotId}
                aria-pressed={l.publicBotId === current.publicBotId}
                className="break-all border-b-2 border-transparent py-1 aria-pressed:border-primary"
                onClick={() => choose(l.publicBotId)}
              >
                {l.name}
                {l.status === "source_retired" ? " · 已卸任" : ""}
              </button>
            ))}
          </div>
          <Drive ctx={ctx} space={current.sourceFileSpaceId} key={current.sourceFileSpaceId} />
        </div>
      )}
    </section>
  );
}
export function TeamFiles({ native, focus }: { native: string; focus: string | null }) {
  const { uid, home } = useStudio();
  const roster = useRoster();
  const team = roster.data?.teams.find((t) => t.space === native);
  return team && !roster.error ? (
    <MountedLedgers key={team.id + focus} ctx={{ uid, home, team: team.id }} focus={focus} />
  ) : null;
}
