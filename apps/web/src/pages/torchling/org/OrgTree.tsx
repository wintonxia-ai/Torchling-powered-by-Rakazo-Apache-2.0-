import { useLingui } from "@lingui/react/macro";
import { Badge, Button, Input } from "@rakazo/ui-web";

import { useMemo, useState } from "react";
import type { TreeNode } from "./model";
import { compositionLabel, memberKindLabel } from "./model";

export function OrgTree({
  nodes,
  selectedId,
  onSelect,
  searchLabel,
  departmentsOnly = false,
}: {
  nodes: readonly TreeNode[];
  selectedId: string;
  onSelect: (id: string) => void;
  searchLabel: string;
  departmentsOnly?: boolean;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");

  const [folded, fold] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    fold((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const needle = query.trim().toLocaleLowerCase();
  const shown = useMemo(() => {
    const ancestors: string[] = [];
    const matches = new Set<string>();
    const visible = departmentsOnly && !needle ? nodes.filter((n) => !n.placement) : nodes;
    const rows = visible.map((node, index) => {
      ancestors.length = node.depth;
      if (needle && node.name.toLocaleLowerCase().includes(needle)) {
        for (const parent of ancestors) matches.add(parent);
        matches.add(node.id);
      }
      const hidden = ancestors.some((id) => folded.has(id));
      ancestors.push(node.id);
      return { node, hidden, branch: (visible[index + 1]?.depth ?? 0) > node.depth };
    });
    return rows.filter((row) => (needle ? matches.has(row.node.id) : !row.hidden));
  }, [needle, nodes, folded, departmentsOnly]);
  return (
    <nav
      aria-label={searchLabel}
      className="flex max-h-72 w-full min-w-0 shrink-0 flex-col gap-3 border-e bg-dialog p-3 md:max-h-[76vh] md:w-[300px] lg:w-[320px]"
    >
      <Input
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        placeholder={searchLabel}
        aria-label={searchLabel}
      />
      <ul className="flex flex-col gap-1 overflow-y-auto">
        {shown.map(({ node, branch }, index) => (
          <li
            key={JSON.stringify([node.kind, node.id, node.placement?.deptId])}
            className="flex items-center gap-1"
            style={{ paddingInlineStart: node.depth * 18, minWidth: 160 + node.depth * 18 }}
          >
            {branch && !needle && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={(folded.has(node.id) ? "展开" : "收起") + node.name}
                aria-expanded={!folded.has(node.id)}
                onClick={() => toggle(node.id)}
              >
                <span aria-hidden>{folded.has(node.id) ? "▸" : "▾"}</span>
              </Button>
            )}
            <Button
              variant="ghost"
              type="button"
              size="lg"
              aria-pressed={node.id === selectedId}
              onClick={() => onSelect(node.id)}
              onKeyDown={(event) => {
                const key = event.key;
                if (key === "ArrowUp" || key === "ArrowDown") {
                  event.preventDefault();
                  const list = event.currentTarget.closest("ul");
                  list
                    ?.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")
                    [index + (key === "ArrowUp" ? -1 : 1)]?.focus();
                } else if (
                  branch &&
                  !needle &&
                  ((key === "ArrowLeft" && !folded.has(node.id)) ||
                    (key === "ArrowRight" && folded.has(node.id)))
                ) {
                  event.preventDefault();
                  toggle(node.id);
                }
              }}
              title={node.name}
              className="h-auto min-h-9 min-w-0 flex-1 gap-2 whitespace-normal rounded-xl px-2 py-1.5 text-body-sm hover:bg-accent aria-pressed:bg-tone-jade/15 aria-pressed:text-tone-jade aria-pressed:ring-1 aria-pressed:ring-tone-jade/25"
            >
              <span
                className="line-clamp-2 min-w-0 flex-1 break-words text-start leading-snug"
                title={node.name}
              >
                {node.name}
              </span>
              {(node.kind === "bot" || node.kind === "human" || node.composition) && (
                <Badge
                  variant={
                    node.kind === "bot" ? "violet" : node.kind === "human" ? "sky" : "outline"
                  }
                  className="shrink-0 text-caption"
                >
                  {node.kind === "human" || node.kind === "bot"
                    ? memberKindLabel(node.kind)
                    : node.composition
                      ? compositionLabel(node.composition)
                      : null}
                </Badge>
              )}
            </Button>
          </li>
        ))}
        {!shown.length && (
          <li className="p-2 text-body-sm text-muted-foreground">{t`没有匹配的对象。`}</li>
        )}
      </ul>
    </nav>
  );
}
