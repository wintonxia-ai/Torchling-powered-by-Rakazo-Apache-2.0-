import type { ReactNode } from "react";

export function Slot({
  name,
  children,
}: {
  name: "capability.harness.banner" | "workbench.sidebar.bottom" | "workbench.detail.tabs";
  children?: ReactNode;
}) {
  if (name === "capability.harness.banner") return null;
  return (
    <div data-slot={name} className="contents">
      {children}
    </div>
  );
}
