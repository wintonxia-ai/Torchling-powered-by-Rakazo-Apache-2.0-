export interface WriteConfirmRequest {
  origin: string;
  actionSummary: string;
  targetLabel: string;
  isHighRisk: boolean;
  timeoutMs: number;
}

export interface WriteConfirmOutcome {
  confirmed: boolean;
  reason: "user_confirmed" | "user_denied" | "timeout" | "aborted";
}

export interface OverlayCallbacks {
  onEmergencyStop: () => void;
  onPauseControl: () => void;
}

const OVERLAY_CSS = `
:host {
  all: initial;
}
.torchling-aura {
  position: fixed;
  inset: 0;
  border: 3px solid #2563eb;
  box-shadow: inset 0 0 0 2px rgba(37, 99, 235, 0.25);
  pointer-events: none;
  z-index: 2147483646;
  box-sizing: border-box;
}
.torchling-bar {
  position: fixed;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 14px;
  border-radius: 999px;
  background: #0f172a;
  color: #f8fafc;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 13px;
  line-height: 1.4;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.35);
  z-index: 2147483647;
  pointer-events: auto;
}
.torchling-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #22c55e;
  flex-shrink: 0;
}
.torchling-origin {
  color: #93c5fd;
  font-weight: 600;
}
.torchling-btn {
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 6px;
  padding: 4px 10px;
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
  font-size: 12px;
  cursor: pointer;
}
.torchling-btn-danger {
  border-color: #dc2626;
  background: #dc2626;
  color: #ffffff;
  font-weight: 600;
}
.torchling-confirm {
  position: fixed;
  top: 58px;
  left: 50%;
  transform: translateX(-50%);
  width: min(520px, calc(100vw - 24px));
  padding: 12px 16px;
  border-radius: 12px;
  background: #ffffff;
  color: #0f172a;
  border: 2px solid #2563eb;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.28);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 13px;
  z-index: 2147483647;
  pointer-events: auto;
}
.torchling-confirm-high-risk {
  border-color: #dc2626;
}
.torchling-confirm-title {
  font-weight: 700;
  margin-bottom: 6px;
}
.torchling-confirm-detail {
  color: #334155;
  margin-bottom: 10px;
  word-break: break-word;
}
.torchling-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.torchling-btn-allow {
  border: 1px solid #2563eb;
  border-radius: 6px;
  padding: 5px 12px;
  background: #2563eb;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.torchling-btn-deny {
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 5px 12px;
  background: #f8fafc;
  color: #0f172a;
  font-size: 12px;
  cursor: pointer;
}
`;

export interface MinimalEventLike {
  isTrusted: boolean;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

export interface MinimalElementLike {
  tagName: string;
  textContent: string | null;
  className: string;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  appendChild<T>(node: T): T;
  remove(): void;
  addEventListener(type: string, listener: (event: MinimalEventLike) => void): void;
  attachShadow(init: { mode: "closed" | "open" }): MinimalShadowRootLike;
  readonly shadowRoot: unknown;
}

export interface MinimalShadowRootLike {
  appendChild<T>(node: T): T;
}

export interface MinimalDocumentLike {
  documentElement: {
    appendChild<T>(node: T): T;
  };
  createElement(tagName: string): MinimalElementLike;
}

/**
 * Closed Shadow DOM overlay for controlled tab indication, emergency stop bar,
 * and first-write / high-risk confirmation bar.
 * Strictly zero innerHTML usage; every action requires event.isTrusted === true.
 */
export class ControlOverlay {
  private readonly doc: MinimalDocumentLike;
  private readonly callbacks: OverlayCallbacks;
  private host: MinimalElementLike | null = null;
  private shadowRoot: MinimalShadowRootLike | null = null;
  private originLabelEl: MinimalElementLike | null = null;
  private confirmCardEl: MinimalElementLike | null = null;
  private pendingResolve: ((outcome: WriteConfirmOutcome) => void) | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(doc: MinimalDocumentLike, callbacks: OverlayCallbacks) {
    this.doc = doc;
    this.callbacks = callbacks;
  }

  mount(origin: string): void {
    if (this.host && this.originLabelEl) {
      this.originLabelEl.textContent = origin;
      return;
    }

    const host = this.doc.createElement("div");
    host.setAttribute("data-torchling-host", "1");
    // Boundary 2: closed Shadow DOM prevents page scripts from querying or tampering.
    const shadow = host.attachShadow({ mode: "closed" });

    const styleEl = this.doc.createElement("style");
    styleEl.textContent = OVERLAY_CSS;
    shadow.appendChild(styleEl);

    const aura = this.doc.createElement("div");
    aura.className = "torchling-aura";
    shadow.appendChild(aura);

    const bar = this.doc.createElement("div");
    bar.className = "torchling-bar";
    bar.setAttribute("role", "status");

    const dot = this.doc.createElement("span");
    dot.className = "torchling-dot";
    bar.appendChild(dot);

    const label = this.doc.createElement("span");
    label.textContent = "Torchling 助手正在操作此标签页 · ";
    bar.appendChild(label);

    const originSpan = this.doc.createElement("span");
    originSpan.className = "torchling-origin";
    originSpan.textContent = origin;
    bar.appendChild(originSpan);

    const pauseBtn = this.doc.createElement("button");
    pauseBtn.className = "torchling-btn";
    pauseBtn.setAttribute("type", "button");
    pauseBtn.setAttribute("data-torchling-action", "pause");
    pauseBtn.textContent = "暂停 / 立即接管";
    pauseBtn.addEventListener("click", (event) => {
      if (!event.isTrusted) {
        return;
      }
      event.preventDefault?.();
      event.stopPropagation?.();
      this.callbacks.onPauseControl();
    });
    bar.appendChild(pauseBtn);

    const stopBtn = this.doc.createElement("button");
    stopBtn.className = "torchling-btn torchling-btn-danger";
    stopBtn.setAttribute("type", "button");
    stopBtn.setAttribute("data-torchling-action", "emergency-stop");
    stopBtn.textContent = "红色急停 (Alt+Shift+X)";
    stopBtn.addEventListener("click", (event) => {
      if (!event.isTrusted) {
        return;
      }
      event.preventDefault?.();
      event.stopPropagation?.();
      this.callbacks.onEmergencyStop();
    });
    bar.appendChild(stopBtn);

    shadow.appendChild(bar);
    this.doc.documentElement.appendChild(host);

    this.host = host;
    this.shadowRoot = shadow;
    this.originLabelEl = originSpan;
  }

  requestWriteConfirmation(req: WriteConfirmRequest): Promise<WriteConfirmOutcome> {
    this.mount(req.origin);
    this.clearPendingConfirmation("aborted");

    return new Promise<WriteConfirmOutcome>((resolve) => {
      if (!this.shadowRoot) {
        resolve({ confirmed: false, reason: "aborted" });
        return;
      }

      const card = this.doc.createElement("div");
      card.className = req.isHighRisk
        ? "torchling-confirm torchling-confirm-high-risk"
        : "torchling-confirm";
      card.setAttribute("role", "alertdialog");
      card.setAttribute("data-torchling-confirm", "1");

      const title = this.doc.createElement("div");
      title.className = "torchling-confirm-title";
      title.textContent = req.isHighRisk
        ? "高危写操作二次确认（仅接受真实人工点击）"
        : "首次写操作轻确认（本站点仅需确认一次）";
      card.appendChild(title);

      const detail = this.doc.createElement("div");
      detail.className = "torchling-confirm-detail";
      const targetPart = req.targetLabel ? ` · 目标控件：「${req.targetLabel}」` : "";
      detail.textContent = `域名：${req.origin} · 动作：${req.actionSummary}${targetPart}`;
      card.appendChild(detail);

      const actions = this.doc.createElement("div");
      actions.className = "torchling-confirm-actions";

      const denyBtn = this.doc.createElement("button");
      denyBtn.className = "torchling-btn-deny";
      denyBtn.setAttribute("type", "button");
      denyBtn.setAttribute("data-torchling-confirm-btn", "deny");
      denyBtn.textContent = "拒绝";
      denyBtn.addEventListener("click", (event) => {
        if (!event.isTrusted) {
          return;
        }
        event.preventDefault?.();
        event.stopPropagation?.();
        this.finishConfirmation({ confirmed: false, reason: "user_denied" });
      });
      actions.appendChild(denyBtn);

      const allowBtn = this.doc.createElement("button");
      allowBtn.className = "torchling-btn-allow";
      allowBtn.setAttribute("type", "button");
      allowBtn.setAttribute("data-torchling-confirm-btn", "allow");
      allowBtn.textContent = "允许执行";
      allowBtn.addEventListener("click", (event) => {
        if (!event.isTrusted) {
          return;
        }
        event.preventDefault?.();
        event.stopPropagation?.();
        this.finishConfirmation({ confirmed: true, reason: "user_confirmed" });
      });
      actions.appendChild(allowBtn);

      card.appendChild(actions);
      this.shadowRoot.appendChild(card);

      this.confirmCardEl = card;
      this.pendingResolve = resolve;
      this.pendingTimer = setTimeout(
        () => {
          this.finishConfirmation({ confirmed: false, reason: "timeout" });
        },
        Math.max(100, req.timeoutMs),
      );
    });
  }

  private finishConfirmation(outcome: WriteConfirmOutcome): void {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (this.confirmCardEl) {
      this.confirmCardEl.remove();
      this.confirmCardEl = null;
    }
    const resolver = this.pendingResolve;
    this.pendingResolve = null;
    resolver?.(outcome);
  }

  private clearPendingConfirmation(reason: "aborted" | "timeout"): void {
    if (this.pendingResolve) {
      this.finishConfirmation({ confirmed: false, reason });
    }
  }

  isMounted(): boolean {
    return this.host !== null;
  }

  isWaitingConfirmation(): boolean {
    return this.pendingResolve !== null;
  }

  unmount(): void {
    this.clearPendingConfirmation("aborted");
    if (this.host) {
      this.host.remove();
      this.host = null;
    }
    this.shadowRoot = null;
    this.originLabelEl = null;
  }
}
