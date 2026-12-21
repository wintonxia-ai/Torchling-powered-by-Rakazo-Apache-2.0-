import type { UIEvent } from "react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** Owned by one keyed conversation. A hidden tab has no useful scroll geometry. */
export function useMessageScroll(messages: unknown, visible = true) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const readingTop = useRef(0);
  const anchor = useRef<{ node: Element; offset?: number } | null>(null);
  const [paused, setPaused] = useState(false);

  const position = useCallback(() => {
    const el = viewport.current;
    if (!el?.clientHeight) return;
    const saved = anchor.current;
    if (follow.current) {
      el.scrollTop = el.scrollHeight;
    } else if (saved && el.contains(saved.node)) {
      const rect = saved.node.getBoundingClientRect();
      // Jump targets remain centered as the return button appears. Prepends
      // keep the exact offset captured while the reader was scrolling.
      const offset = saved.offset ?? Math.max(0, (el.clientHeight - rect.height) / 2);
      el.scrollTop += rect.top - el.getBoundingClientRect().top - offset;
    } else {
      el.scrollTop = readingTop.current;
    }
    readingTop.current = el.scrollTop;
  }, []);

  useLayoutEffect(() => {
    if (!visible || !viewport.current || !content.current) return;
    position();
    if (typeof ResizeObserver === "undefined") return;
    // Both late message layout and a smaller viewport (e.g. a taller composer) matter.
    const observer = new ResizeObserver(position);
    observer.observe(viewport.current);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [visible, messages, position]);

  function onScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget;
    if (!el.clientHeight || el.scrollTop === readingTop.current) return;
    anchor.current = null;
    readingTop.current = el.scrollTop;
    follow.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
    setPaused(!follow.current);
  }

  function restoreReading(top: number) {
    const el = viewport.current;
    if (!el || follow.current) return;
    el.scrollTop = top;
    // The layout effect, resize observer and queued scroll event must agree on the clamped value.
    readingTop.current = el.scrollTop;
  }

  function beforePrepend() {
    // Capture at response time, so reading while the request is in flight is safe.
    const el = viewport.current;
    const node = content.current?.querySelector(":scope > ol > li");
    if (el?.clientHeight && node) {
      anchor.current = {
        node,
        offset: node.getBoundingClientRect().top - el.getBoundingClientRect().top,
      };
    }
    follow.current = false;
    setPaused(true);
  }

  function center(row: Element) {
    const el = viewport.current;
    if (!el?.contains(row)) return;
    follow.current = false;
    setPaused(true);
    anchor.current = { node: row };
    position();
  }

  function latest() {
    anchor.current = null;
    follow.current = true;
    setPaused(false);
    position();
  }
  return { viewport, content, onScroll, paused, latest, center, beforePrepend, restoreReading };
}
