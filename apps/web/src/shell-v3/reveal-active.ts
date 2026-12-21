// Scroll only the horizontal strip. Opening a tab must not move the page.
export function revealActive(node: HTMLElement | null) {
  const rail = node?.parentElement;
  if (!node || !rail) return;
  const reveal = () => {
    if (rail.scrollWidth <= rail.clientWidth) return;
    const bounds = rail.getBoundingClientRect();
    const item = node.getBoundingClientRect();
    const dx =
      item.left < bounds.left
        ? item.left - bounds.left - 8
        : item.right > bounds.right
          ? item.right - bounds.right + 8
          : 0;
    if (dx) {
      node.scrollIntoView?.({ inline: "nearest", block: "nearest", behavior: "instant" });
      const itemNow = node.getBoundingClientRect();
      if (itemNow.left < bounds.left || itemNow.right > bounds.right)
        rail.scrollBy({ left: dx, behavior: "instant" });
    }
  };
  reveal();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(reveal);
  observer.observe(rail);
  observer.observe(node);
  return () => observer.disconnect();
}
