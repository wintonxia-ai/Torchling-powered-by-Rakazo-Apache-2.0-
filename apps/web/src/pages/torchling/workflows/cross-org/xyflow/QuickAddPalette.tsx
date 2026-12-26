import { Button, Input } from "@rakazo/ui-web";
import { Archive, Bot, Search, ShieldCheck, Users, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useEventListener } from "../../../../../lib/use-event-listener";
import type { Point } from "../layout";
import { label } from "../schemas";
import type { FlowCanvasXYProps, QuickAddRequest } from "./contracts";

const sections = [
  { name: "我的 AI 组织", icon: Bot },
  { name: "我加入的团队空间", icon: Users },
  { name: "人工审批门", icon: ShieldCheck },
  { name: "产物归档", icon: Archive },
];

function matches(query: string, text: string) {
  const source = text.toLocaleLowerCase();
  return query
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => {
      let cursor = 0;
      for (const char of word) {
        const next = source.indexOf(char, cursor);
        if (next < 0) return false;
        cursor = next + char.length;
      }
      return true;
    });
}

type Props = Pick<FlowCanvasXYProps, "spaces" | "quickAdd"> & {
  count: number;
  anchor: Point;
  position: Point;
  close: () => void;
};

export function QuickAddPalette({ spaces, quickAdd, count, anchor, position, close }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const results = useId();
  const [query, search] = useState("");
  const [cursor, select] = useState(0);
  const rows = sections.flatMap(({ name, icon }, group) =>
    spaces.flatMap((space) => {
      const mine = space.spaceKind === "ai_org" && space.ownedByMe;
      if ((group === 0 && !mine) || (group === 1 && mine)) return [];
      const title = label(space.name);
      const owner = label(space.ownerName);
      const people = space.assignees.map((a) => label(a.name));
      const variant: QuickAddRequest["variant"] =
        group === 2 ? "review_gate" : group === 3 ? "archive" : count ? "ai_seat" : "trigger";
      const template =
        group === 3 ? "交付归档" : group === 2 ? "真人负责人" : count ? "协作席位" : "起点";
      if (!matches(query, [name, title, owner, template, ...people].join(" "))) return [];
      return [{ spaceId: space.spaceId, title, owner, variant, group, name, icon }];
    }),
  );
  const index = Math.min(cursor, rows.length - 1);
  const activeId = index >= 0 ? `${results}-${index}` : undefined;
  const limit = count >= 24;
  const empty = limit
    ? "已达 24 个节点上限"
    : !spaces.length
      ? "暂无可用协作空间"
      : !rows.length
        ? "未找到匹配的节点"
        : null;

  useLayoutEffect(() => {
    dialog.current?.querySelector("input")?.focus();
  }, []);
  useLayoutEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);
  useEventListener(document, "pointerdown", (event) => {
    if (event.target instanceof Node && !dialog.current?.contains(event.target)) close();
  });
  function choose(i: number) {
    const row = rows[i];
    if (!row || limit) return;
    close();
    quickAdd({ spaceId: row.spaceId, variant: row.variant, position });
  }

  return (
    <div
      className="wf-add"
      ref={dialog}
      role="dialog"
      aria-label="快速添加节点"
      style={{
        left: `clamp(8px, ${anchor.x}px, 100% - 328px)`,
        top: `clamp(8px, ${anchor.y}px, 100% - 388px)`,
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") close();
        else if (event.key === "Enter" && event.target instanceof HTMLInputElement) choose(index);
        else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length) {
          select((index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
        } else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className="wf-row">
        <Search size={16} />
        <Input
          aria-label="搜索节点"
          placeholder="搜索空间、负责人或模板"
          role="combobox"
          aria-expanded={!empty}
          aria-controls={results}
          aria-activedescendant={empty ? undefined : activeId}
          value={query}
          onChange={(event) => {
            search(event.target.value);
            select(0);
          }}
        />
        <Button variant="ghost" size="icon" aria-label="关闭快速添加" onClick={close}>
          <X />
        </Button>
      </div>
      {empty && (
        <p className="p-4 text-center text-body-sm text-muted-foreground" role="status">
          {empty}
        </p>
      )}
      <div id={results} role="listbox" aria-label="可添加节点" className="min-h-0 overflow-y-auto">
        {!empty &&
          rows.map(({ name, group, title, owner, spaceId, icon: Icon }, i) => (
            <div key={`${group}:${spaceId}`}>
              {rows[i - 1]?.group !== group && (
                <div className="px-2 py-2 text-label text-muted-foreground">{name}</div>
              )}
              <button
                role="option"
                aria-selected={index === i}
                type="button"
                tabIndex={-1}
                className="wf-row text-body-sm"
                id={`${results}-${i}`}
                onPointerMove={() => select(i)}
                onClick={() => choose(i)}
              >
                <Icon size={16} />
                <span className="truncate">{title}</span>
                <span className="ms-auto truncate text-label text-muted-foreground">{owner}</span>
              </button>
            </div>
          ))}
      </div>
    </div>
  );
}
