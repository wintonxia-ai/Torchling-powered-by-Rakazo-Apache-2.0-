import type { ClipboardEvent, DragEvent } from "react";
import { useState } from "react";

export function useFileDropZone(add: (files: File[]) => void, enabled = true) {
  const [dragging, set] = useState(false);
  function intercept(e: DragEvent) {
    if (!e.dataTransfer.types.includes("Files")) return false;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = enabled ? "copy" : "none";
    return true;
  }
  function over(e: DragEvent) {
    if (intercept(e)) set(enabled);
  }
  return {
    dragging: enabled && dragging,
    bindings: {
      onDragEnterCapture: over,
      onDragOverCapture: over,
      onDragLeaveCapture(e: DragEvent) {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
          set(false);
      },
      onDropCapture(e: DragEvent) {
        set(false);
        if (intercept(e) && enabled) add(Array.from(e.dataTransfer.files));
      },
      onPasteCapture(e: ClipboardEvent) {
        if (!enabled || !e.clipboardData.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        add(Array.from(e.clipboardData.files));
      },
    },
  };
}
