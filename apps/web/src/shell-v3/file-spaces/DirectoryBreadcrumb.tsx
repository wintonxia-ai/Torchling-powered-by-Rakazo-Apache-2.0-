import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMedia } from "../../lib/pages/pages";
import type { Folder, Space } from "./client";
import { spaceLink } from "./client";

const crumbLink =
  "inline-flex shrink-0 items-center rounded-lg px-2 py-1.5 text-body-sm hover:bg-muted aria-[current=page]:bg-secondary aria-[current=page]:font-medium";

export function DirectoryBreadcrumb({
  active,
  trail,
  view,
  q,
  fallbackTitle,
  sharedPrivate,
}: {
  active?: Space;
  trail: Folder[];
  view: string;
  q: string;
  fallbackTitle?: string;
  sharedPrivate?: {
    fileSpace: Space;
    orgName: string;
    orgSpaceId: string;
    history?: boolean;
  };
}) {
  const narrow = useMedia("(max-width: 767px)");
  const navRef = useRef<HTMLElement>(null);
  const currentRef = useRef<HTMLAnchorElement>(null);
  const tailRef = useRef<HTMLSpanElement>(null);
  const pathKey = `${active?.id ?? ""}:${trail.map((f) => f.id).join("/")}:${view}:${q}`;
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [pathKey]);

  const collapsed = narrow && trail.length > 2;
  const hiddenTrail = collapsed ? trail.slice(0, -2) : [];
  const visibleTrail = collapsed ? trail.slice(-2) : trail;

  useEffect(() => {
    const nav = navRef.current;
    if (nav) {
      nav.scrollLeft = nav.scrollWidth;
    }
    const endTarget = tailRef.current ?? currentRef.current;
    if (endTarget && typeof endTarget.scrollIntoView === "function") {
      endTarget.scrollIntoView({ block: "nearest", inline: "end" });
    }
  }, [pathKey, narrow, expanded]);

  return (
    <>
      <nav
        ref={navRef}
        className="flex min-w-0 max-w-full flex-1 items-center gap-0.5 overflow-x-auto scroll-smooth whitespace-nowrap max-md:order-last max-md:basis-full"
        aria-label="文件路径"
      >
        {active ? (
          <>
            {sharedPrivate ? (
              <>
                <Link
                  className={`${crumbLink} font-medium ${narrow ? "max-w-[5.75rem]" : ""}`}
                  to={spaceLink(sharedPrivate.fileSpace)}
                  title="我的私人空间"
                >
                  <span className="truncate">我的私人空间</span>
                </Link>
                <span className="inline-flex shrink-0 items-center gap-0.5">
                  <span aria-hidden="true" className="text-muted-foreground">
                    /
                  </span>
                  <Link
                    className={crumbLink}
                    to={`/w/space/private?disk=${encodeURIComponent(sharedPrivate.fileSpace.id)}&orgSpaceId=${encodeURIComponent(sharedPrivate.orgSpaceId)}`}
                    title="私人 AI 组织专区"
                  >
                    私人 AI 组织专区
                  </Link>
                </span>
                <span className="inline-flex shrink-0 items-center gap-0.5">
                  <span aria-hidden="true" className="text-muted-foreground">
                    /
                  </span>
                  <Link
                    ref={trail.length === 0 && !view && !q ? currentRef : undefined}
                    className={`${crumbLink} font-medium`}
                    to={`/w/space/private?disk=${encodeURIComponent(sharedPrivate.fileSpace.id)}&orgSpaceId=${encodeURIComponent(sharedPrivate.orgSpaceId)}`}
                    title={sharedPrivate.orgName}
                    aria-current={trail.length === 0 && !view && !q ? "page" : undefined}
                  >
                    <span className="truncate">
                      {sharedPrivate.history
                        ? `${sharedPrivate.orgName}（历史只读）`
                        : sharedPrivate.orgName}
                    </span>
                  </Link>
                </span>
                <span className="ms-1 shrink-0 text-label text-muted-foreground">
                  🔗 共用私人盘
                </span>
              </>
            ) : (
              <Link
                ref={trail.length === 0 && !view && !q ? currentRef : undefined}
                className={`${crumbLink} font-medium ${narrow ? "max-w-[5.75rem]" : ""}`}
                to={spaceLink(active)}
                title={active.name}
                aria-current={trail.length === 0 && !view && !q ? "page" : undefined}
              >
                <span className="truncate">{active.name}</span>
              </Link>
            )}
            {hiddenTrail.length > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5">
                <span aria-hidden="true" className="text-muted-foreground">
                  /
                </span>
                <button
                  type="button"
                  aria-label="展开中间目录"
                  aria-expanded={expanded}
                  title={`展开 ${hiddenTrail.length} 级中间目录`}
                  onClick={() => setExpanded((prev) => !prev)}
                  className="inline-flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded-md px-1.5 text-body-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  …
                </button>
              </span>
            )}
            {visibleTrail.map((folder, index) => {
              const isCurrent = index === visibleTrail.length - 1 && !view && !q;
              return (
                <span className="inline-flex shrink-0 items-center gap-0.5" key={folder.id}>
                  <span aria-hidden="true" className="text-muted-foreground">
                    /
                  </span>
                  <Link
                    ref={isCurrent ? currentRef : undefined}
                    className={`${crumbLink} ${
                      narrow ? (isCurrent ? "max-w-[8rem]" : "max-w-[6.25rem]") : ""
                    }`}
                    to={
                      sharedPrivate
                        ? `${spaceLink(active, folder.id)}${spaceLink(active, folder.id).includes("?") ? "&" : "?"}orgSpaceId=${encodeURIComponent(sharedPrivate.orgSpaceId)}${sharedPrivate.history ? "&history=1" : ""}`
                        : spaceLink(active, folder.id)
                    }
                    title={folder.name}
                    aria-current={isCurrent ? "page" : undefined}
                  >
                    <span className="truncate">{folder.name}</span>
                  </Link>
                </span>
              );
            })}
            {view && (
              <span
                ref={!q ? tailRef : undefined}
                className="inline-flex shrink-0 items-center gap-1 px-1 text-body-sm"
              >
                <span aria-hidden="true" className="text-muted-foreground">
                  /
                </span>
                <span>{view === "trash" ? "回收站" : "最近查看"}</span>
              </span>
            )}
            {q && (
              <span
                ref={tailRef}
                className="inline-flex shrink-0 items-center gap-1 px-1 text-body-sm"
              >
                <span aria-hidden="true" className="text-muted-foreground">
                  /
                </span>
                <span>搜索 “{q}”</span>
              </span>
            )}
          </>
        ) : (
          <span className="truncate px-1 text-body-sm">{fallbackTitle}</span>
        )}
      </nav>
      {active && expanded && hiddenTrail.length > 0 && (
        <section
          aria-label="中间目录"
          className="order-last flex basis-full flex-wrap items-center gap-1 border-t pt-1.5 text-body-sm"
        >
          <span className="text-label text-muted-foreground">上级路径：</span>
          {hiddenTrail.map((folder, index) => (
            <span className="inline-flex max-w-full items-center gap-1" key={folder.id}>
              {index > 0 && (
                <span aria-hidden="true" className="text-muted-foreground">
                  /
                </span>
              )}
              <Link
                className="inline-flex max-w-[12rem] items-center truncate rounded-md bg-muted/60 px-2 py-1 text-label hover:bg-muted"
                to={
                  sharedPrivate
                    ? `${spaceLink(active, folder.id)}${spaceLink(active, folder.id).includes("?") ? "&" : "?"}orgSpaceId=${encodeURIComponent(sharedPrivate.orgSpaceId)}${sharedPrivate.history ? "&history=1" : ""}`
                    : spaceLink(active, folder.id)
                }
                title={folder.name}
                onClick={() => setExpanded(false)}
              >
                <span className="truncate">{folder.name}</span>
              </Link>
            </span>
          ))}
        </section>
      )}
    </>
  );
}
