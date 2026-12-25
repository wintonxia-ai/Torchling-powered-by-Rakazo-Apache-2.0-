import { checkHardDenylist } from "../protocol/denylist.ts";
import type { ChromeApiLike, PopupStatusResponse } from "../protocol/types.ts";

const DEFAULT_SERVER_URL = "https://torchling.com";

function getChromeApi(): ChromeApiLike {
  return (globalThis as unknown as { chrome: ChromeApiLike }).chrome;
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing popup element #${id}`);
  }
  return el as T;
}

function setFeedback(message: string, kind: "ok" | "error" | "info" = "info"): void {
  const box = getEl<HTMLParagraphElement>("feedback-box");
  box.textContent = message;
  box.className =
    kind === "error"
      ? "feedback feedback-error"
      : kind === "ok"
        ? "feedback feedback-ok"
        : "feedback";
}

function clearChildren(node: HTMLElement): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function renderStatus(status: PopupStatusResponse, onRemoveOrigin: (origin: string) => void): void {
  const badge = getEl<HTMLSpanElement>("status-badge");
  if (status.emergencyStopped) {
    badge.textContent = "已急停";
    badge.className = "badge badge-stopped";
  } else if (status.connected) {
    badge.textContent = "已连接";
    badge.className = "badge badge-online";
  } else {
    badge.textContent = "未连接";
    badge.className = "badge badge-offline";
  }

  const serverInput = getEl<HTMLInputElement>("server-url-input");
  if (!serverInput.value.trim()) {
    serverInput.value = status.serverBaseUrl || DEFAULT_SERVER_URL;
  }

  const meta = getEl<HTMLParagraphElement>("session-meta");
  if (status.sessionId && status.connected) {
    const expText = status.expiresAt ? ` · 有效期至 ${status.expiresAt}` : "";
    meta.textContent = `会话 ${status.sessionId.slice(0, 12)}...${expText}`;
  } else if (status.lastError) {
    meta.textContent = `提示：${status.lastError}`;
  } else {
    meta.textContent = "在 Torchling 个人空间顶栏点击「连接本机 Chrome」获取 6 位配对码。";
  }

  const list = getEl<HTMLUListElement>("allowed-origins-list");
  clearChildren(list);

  if (status.allowedOrigins.length === 0) {
    const empty = document.createElement("li");
    empty.className = "origin-empty";
    empty.textContent = "暂无已授权站点（默认空集合）";
    list.appendChild(empty);
    return;
  }

  for (const origin of status.allowedOrigins) {
    const li = document.createElement("li");
    li.className = "origin-item";

    const textSpan = document.createElement("span");
    textSpan.textContent = origin;
    li.appendChild(textSpan);

    const removeBtn = document.createElement("button");
    removeBtn.className = "btn btn-link";
    removeBtn.type = "button";
    removeBtn.textContent = "撤销";
    removeBtn.addEventListener("click", () => {
      onRemoveOrigin(origin);
    });
    li.appendChild(removeBtn);

    list.appendChild(li);
  }
}

async function detectCurrentTabOrigin(chromeApi: ChromeApiLike): Promise<string | null> {
  const pill = getEl<HTMLSpanElement>("current-origin");
  const allowBtn = getEl<HTMLButtonElement>("allow-origin-btn");

  const tabs = await chromeApi.tabs.query({ active: true, currentWindow: true });
  const rawUrl = tabs[0]?.url;
  if (!rawUrl) {
    pill.textContent = "不可授权页面";
    allowBtn.disabled = true;
    return null;
  }

  const denyCheck = checkHardDenylist(rawUrl);
  if (!denyCheck.allowed) {
    pill.textContent = "硬禁区（不可授权）";
    allowBtn.disabled = true;
    setFeedback(`安全拦截：${denyCheck.reason}`, "error");
    return null;
  }

  pill.textContent = denyCheck.origin;
  allowBtn.disabled = false;
  return denyCheck.origin;
}

export async function initPopup(): Promise<void> {
  const chromeApi = getChromeApi();
  let currentOrigin: string | null = null;

  const refresh = async (): Promise<void> => {
    const res = (await chromeApi.runtime.sendMessage({ type: "POPUP_GET_STATUS" })) as {
      ok?: boolean;
      status?: PopupStatusResponse;
    };
    if (res?.ok && res.status) {
      renderStatus(res.status, (origin) => {
        void handleRemoveOrigin(origin);
      });
    }
    currentOrigin = await detectCurrentTabOrigin(chromeApi);
  };

  const handleRemoveOrigin = async (origin: string): Promise<void> => {
    await chromeApi.runtime.sendMessage({ type: "POPUP_REMOVE_ORIGIN", origin });
    setFeedback(`已撤销站点 ${origin} 的本次会话授权`, "info");
    await refresh();
  };

  const pairBtn = getEl<HTMLButtonElement>("pair-btn");
  pairBtn.addEventListener("click", () => {
    void (async () => {
      const serverBaseUrl =
        getEl<HTMLInputElement>("server-url-input").value.trim() || DEFAULT_SERVER_URL;
      const code = getEl<HTMLInputElement>("pair-code-input").value.trim();
      pairBtn.disabled = true;
      setFeedback("正在执行 ECDH P-256 密钥协商并连接 WSS...", "info");
      try {
        const res = (await chromeApi.runtime.sendMessage({
          type: "POPUP_PAIR",
          serverBaseUrl,
          code,
        })) as { ok?: boolean; message?: string };
        if (res?.ok) {
          getEl<HTMLInputElement>("pair-code-input").value = "";
          setFeedback("配对成功，已建立加密 WSS 通道", "ok");
        } else {
          setFeedback(res?.message ?? "配对失败，请确认配对码未过期", "error");
        }
      } finally {
        pairBtn.disabled = false;
        await refresh();
      }
    })();
  });

  const allowBtn = getEl<HTMLButtonElement>("allow-origin-btn");
  allowBtn.addEventListener("click", () => {
    void (async () => {
      if (!currentOrigin) {
        return;
      }
      const denyCheck = checkHardDenylist(currentOrigin);
      if (!denyCheck.allowed) {
        setFeedback(`命中不可关闭硬禁区：${denyCheck.reason}`, "error");
        return;
      }
      const granted = await chromeApi.permissions.request({
        origins: [`${denyCheck.origin}/*`],
      });
      if (!granted) {
        setFeedback("未获得浏览器主机权限授权", "error");
        return;
      }
      const res = (await chromeApi.runtime.sendMessage({
        type: "POPUP_ALLOW_ORIGIN",
        origin: denyCheck.origin,
      })) as { ok?: boolean; message?: string };
      if (res?.ok) {
        setFeedback(`已授权 ${denyCheck.origin}（仅本次浏览器会话有效）`, "ok");
      } else {
        setFeedback(res?.message ?? "授权失败", "error");
      }
      await refresh();
    })();
  });

  const stopBtn = getEl<HTMLButtonElement>("emergency-stop-btn");
  stopBtn.addEventListener("click", () => {
    void (async () => {
      await chromeApi.runtime.sendMessage({
        type: "POPUP_EMERGENCY_STOP",
        reason: "popup_red_button",
      });
      setFeedback("已执行原子红色急停：连接已断、密钥已清、全部站点权限已撤销", "ok");
      await refresh();
    })();
  });

  await refresh();
}

if (typeof document !== "undefined" && typeof globalThis !== "undefined") {
  const maybeChrome = (globalThis as unknown as { chrome?: ChromeApiLike }).chrome;
  if (maybeChrome?.runtime?.sendMessage) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => {
        void initPopup();
      });
    } else {
      void initPopup();
    }
  }
}
