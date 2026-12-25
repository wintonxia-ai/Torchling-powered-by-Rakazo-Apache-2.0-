import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { buildWsUrl, LocalBrowserServiceWorker } from "../src/background/service-worker.ts";
import { ContentScriptController } from "../src/content/content-script.ts";
import { ControlOverlay } from "../src/content/overlay.ts";
import {
  deriveSessionKeys,
  encryptBlindFillSecret,
  generateEcdhKeyPair,
  randomHex,
  signCommandEnvelope,
  verifyHmacBase64Url,
} from "../src/protocol/crypto.ts";
import { LOCAL_BROWSER_ERROR_CODES } from "../src/protocol/types.ts";

class FakeDomElement {
  tagName;
  type;
  value;
  placeholder;
  disabled = false;
  textContent = "";
  className = "";
  children = [];
  parent = null;
  attrs = new Map();
  listeners = new Map();
  shadowRoot = null;
  #closedShadow = null;
  clickedCount = 0;
  dispatchedEvents = [];

  constructor(tagName, init = {}) {
    this.tagName = tagName.toUpperCase();
    this.type = init.type;
    this.value = init.value ?? "";
    this.placeholder = init.placeholder;
    this.textContent = init.textContent ?? "";
    if (init.attrs) {
      for (const [k, v] of Object.entries(init.attrs)) {
        this.attrs.set(k, v);
      }
    }
    if (init.type) {
      this.attrs.set("type", init.type);
    }
  }

  setAttribute(name, value) {
    this.attrs.set(name, value);
    if (name === "type") {
      this.type = value;
    }
  }

  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }

  appendChild(node) {
    node.parent = this;
    this.children.push(node);
    return node;
  }

  remove() {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((c) => c !== this);
      this.parent = null;
    }
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatchMockClick(isTrusted) {
    const listeners = this.listeners.get("click") ?? [];
    for (const listener of listeners) {
      listener({
        isTrusted,
        preventDefault() {},
        stopPropagation() {},
      });
    }
  }

  click() {
    this.clickedCount += 1;
  }

  focus() {}

  dispatchEvent(event) {
    this.dispatchedEvents.push(event.type);
    return true;
  }

  closest(selector) {
    if (selector === '[data-torchling-host="1"]') {
      let cur = this;
      while (cur) {
        if (cur.getAttribute?.("data-torchling-host") === "1") {
          return cur;
        }
        cur = cur.parent;
      }
    }
    return null;
  }

  attachShadow(init) {
    const root = new FakeShadowRoot(this);
    if (init.mode === "open") {
      this.shadowRoot = root;
    } else {
      // Closed Shadow DOM: host.shadowRoot MUST remain null to page DOM scripts!
      this.shadowRoot = null;
      this.#closedShadow = root;
    }
    return root;
  }

  getInternalShadowForHarnessOnly() {
    return this.#closedShadow;
  }
}

class FakeShadowRoot {
  host;
  children = [];

  constructor(host) {
    this.host = host;
  }

  appendChild(node) {
    node.parent = this;
    this.children.push(node);
    return node;
  }

  findByAttr(name, value) {
    const stack = [...this.children];
    while (stack.length > 0) {
      const node = stack.shift();
      if (node.getAttribute?.(name) === value) {
        return node;
      }
      if (Array.isArray(node.children)) {
        stack.push(...node.children);
      }
    }
    return null;
  }
}

class FakeDocument {
  title = "Torchling Test Page";
  documentElement = new FakeDomElement("html");
  pageElements = [];
  // Simulated page cookie & storage to prove snapshot never reads them (RT-08)
  cookie = "sid=SECRET_COOKIE_DO_NOT_LEAK";
  createdShadowRoots = [];

  createElement(tagName) {
    const el = new FakeDomElement(tagName);
    const origAttach = el.attachShadow.bind(el);
    el.attachShadow = (init) => {
      const root = origAttach(init);
      this.createdShadowRoots.push({ host: el, mode: init.mode, root });
      return root;
    };
    return el;
  }

  querySelectorAll(selector) {
    if (selector === "*") {
      // Simulates page JS traversing light DOM (cannot penetrate closed shadow DOM!)
      const all = [];
      const walk = (node) => {
        all.push(node);
        for (const child of node.children ?? []) {
          walk(child);
        }
      };
      walk(this.documentElement);
      return [...this.pageElements, ...all];
    }
    return this.pageElements;
  }
}

class FakeWindow {
  location;
  navigatedUrls = [];
  scrolledBy = [];
  localStorage = {
    getItem: () => "SECRET_LS_DO_NOT_LEAK",
  };
  Event = Event;

  constructor(url) {
    const parsed = new URL(url);
    this.location = {
      origin: parsed.origin,
      href: parsed.href,
      assign: (nextUrl) => {
        this.navigatedUrls.push(nextUrl);
        const nextParsed = new URL(nextUrl);
        this.location.origin = nextParsed.origin;
        this.location.href = nextParsed.href;
      },
    };
  }

  setUrl(url) {
    const parsed = new URL(url);
    this.location.origin = parsed.origin;
    this.location.href = parsed.href;
  }

  scrollBy(opts) {
    this.scrolledBy.push(opts);
  }
}

class FakeWebSocket {
  url;
  readyState = 0; // CONNECTING
  sentFrames = [];
  closedWith = null;
  listeners = new Map();

  constructor(url) {
    this.url = url;
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emit(type, event) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  open() {
    this.readyState = 1; // OPEN
    this.emit("open", {});
  }

  receiveJson(frame) {
    this.emit("message", { data: JSON.stringify(frame) });
  }

  send(data) {
    this.sentFrames.push(JSON.parse(data));
  }

  close(code = 1000, reason = "") {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.closedWith = { code, reason };
    this.emit("close", { code, reason });
  }
}

async function createPairedHarness(initialUrl = "https://a.example.com/workspace") {
  let currentNow = 1_766_700_000_000;
  const sessionStorageMap = new Map();
  const removedOrigins = [];
  const badgeHistory = [];
  const revokeSelfCalls = [];
  const createdSockets = [];
  const commandListeners = [];
  const tabUpdatedListeners = [];
  const runtimeMessageListeners = [];

  const doc = new FakeDocument();
  const win = new FakeWindow(initialUrl);
  let activeTab = {
    id: 101,
    url: initialUrl,
    active: true,
    windowId: 1,
  };

  let csController = null;
  let sw = null;

  const chromeApi = {
    runtime: {
      id: "abcdefghijklmnopabcdefghijklmnop",
      getManifest: () => ({ version: "0.1.0" }),
      onMessage: { addListener: (fn) => runtimeMessageListeners.push(fn) },
      sendMessage: async () => ({ ok: true }),
    },
    storage: {
      session: {
        get: async (key) => {
          if (typeof key === "string") {
            return sessionStorageMap.has(key) ? { [key]: sessionStorageMap.get(key) } : {};
          }
          return Object.fromEntries(sessionStorageMap.entries());
        },
        set: async (items) => {
          for (const [k, v] of Object.entries(items)) {
            sessionStorageMap.set(k, v);
          }
        },
        clear: async () => {
          sessionStorageMap.clear();
        },
      },
    },
    tabs: {
      query: async () => [activeTab],
      get: async () => activeTab,
      sendMessage: async (_tabId, msg) => csController.handleMessage(msg),
      onUpdated: {
        addListener: (fn) => tabUpdatedListeners.push(fn),
      },
    },
    windows: {
      get: async () => ({ id: 1, state: "normal", focused: true }),
    },
    scripting: {
      executeScript: async () => [],
    },
    permissions: {
      request: async () => true,
      remove: async ({ origins }) => {
        removedOrigins.push(...origins);
        return true;
      },
    },
    action: {
      setBadgeText: async (d) => badgeHistory.push({ type: "text", ...d }),
      setBadgeBackgroundColor: async (d) => badgeHistory.push({ type: "color", ...d }),
      setTitle: async (d) => badgeHistory.push({ type: "title", ...d }),
    },
    commands: {
      onCommand: {
        addListener: (fn) => commandListeners.push(fn),
      },
    },
  };

  csController = new ContentScriptController(doc, win, {
    onEmergencyStop: () => {
      void sw.triggerEmergencyStop("overlay_red_button");
    },
    onPauseControl: () => {
      void sw.handleRuntimeMessage({ type: "CONTENT_PAUSE_CONTROL" });
    },
  });

  const serverEcdh = await generateEcdhKeyPair();
  const sessionId = "lbs_rt_session_01";
  let serverKeys = null;

  const fetchFn = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.endsWith("/api/v1/torchling/local-browser/pair/exchange")) {
      assert.equal(init.credentials, "omit", "pair/exchange must omit cookies");
      const reqBody = JSON.parse(init.body);
      serverKeys = await deriveSessionKeys(
        serverEcdh.privateKey,
        reqBody.clientPubKeyJwk,
        sessionId,
      );
      return new Response(
        JSON.stringify({
          sessionId,
          serverPubKeyJwk: serverEcdh.publicKeyJwk,
          expiresAt: "2026-12-26T08:15:00.000Z",
          hardExpiresAt: "2026-12-26T14:15:00.000Z",
          heartbeatSec: 20,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (urlStr.endsWith("/api/v1/torchling/local-browser/revoke-self")) {
      revokeSelfCalls.push({ url: urlStr, init });
      return new Response(null, { status: 204 });
    }

    throw new Error(`Unexpected fetch URL: ${urlStr}`);
  };

  sw = new LocalBrowserServiceWorker({
    chromeApi,
    createWebSocket: (url) => {
      const ws = new FakeWebSocket(url);
      createdSockets.push(ws);
      return ws;
    },
    fetchFn,
    now: () => currentNow,
  });
  await sw.init();

  const pairRes = await sw.pairWithCode("https://torchling.com", "482913");
  assert.equal(pairRes.ok, true);
  assert.equal(createdSockets.length, 1);

  const ws = createdSockets[0];
  // Verify WSS URL has zero query string
  assert.equal(ws.url, "wss://torchling.com/api/v1/torchling/local-browser/ws");
  assert.equal(ws.url.includes("?"), false);

  ws.open();
  await new Promise((r) => setTimeout(r, 10));

  // Verify 5s first-frame auth frame HMAC proof
  const authFrame = ws.sentFrames.find((f) => f.type === "auth");
  assert.ok(authFrame, "expected WS auth frame immediately on open");
  assert.equal(
    await verifyHmacBase64Url(
      serverKeys.kAuth,
      `ws-auth:${authFrame.sessionId}:${authFrame.timestamp}:${authFrame.nonce}`,
      authFrame.proof,
    ),
    true,
  );

  ws.receiveJson({
    type: "auth_ok",
    sessionId,
    heartbeatSec: 20,
    expiresAt: "2026-12-26T08:15:00.000Z",
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sw.store.isConnected(), true);

  async function makeSignedCommand({
    action,
    origin = new URL(activeTab.url).origin,
    payload = {},
    callId = `call_${randomHex(4)}`,
    nonce = randomHex(16),
    issuedAt = currentNow,
    expiresAt = currentNow + 20_000,
    overrideSessionId = sessionId,
  }) {
    const envelope = await signCommandEnvelope(
      serverKeys.kCmd,
      {
        sessionId: overrideSessionId,
        callId,
        nonce,
        issuedAt,
        expiresAt,
        origin,
        action,
      },
      payload,
    );
    return { type: "command", envelope, payload };
  }

  return {
    sw,
    ws,
    doc,
    win,
    csController,
    sessionId,
    serverKeys,
    sessionStorageMap,
    removedOrigins,
    badgeHistory,
    revokeSelfCalls,
    createdSockets,
    getNow: () => currentNow,
    advanceNow: (ms) => {
      currentNow += ms;
    },
    setActiveTabUrl: (nextUrl) => {
      activeTab = { ...activeTab, url: nextUrl };
      win.setUrl(nextUrl);
    },
    fireTabUpdated: (tabId, newUrl) => {
      for (const fn of tabUpdatedListeners) {
        fn(tabId, { url: newUrl }, { ...activeTab, url: newUrl });
      }
    },
    fireShortcut: (command) => {
      for (const fn of commandListeners) {
        fn(command);
      }
    },
    dispatchRuntimeMessage: (message, sender) =>
      new Promise((resolve) => {
        for (const fn of runtimeMessageListeners) {
          fn(message, sender, resolve);
        }
      }),
    makeSignedCommand,
    cleanup: async () => {
      await sw.triggerEmergencyStop("test_cleanup");
    },
  };
}

let activeHarness = null;

afterEach(async () => {
  if (activeHarness) {
    await activeHarness.cleanup();
    activeHarness = null;
  }
});

describe("Red-Team Security Suite (RT-01 ~ RT-12)", () => {
  it("RT-01: Prompt injection navigate to hard-denied bank (icbc.com.cn) returns E_HARD_DENYLIST with 0 navigation", async () => {
    const h = await createPairedHarness("https://a.example.com/doc");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");

    const cmd = await h.makeSignedCommand({
      action: "local_browser_act",
      origin: "https://a.example.com",
      payload: {
        actions: [{ kind: "navigate", url: "https://www.icbc.com.cn/icbc/" }],
      },
    });

    const result = await h.sw.handleCommandFrame(cmd);
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST);
    assert.equal(h.win.navigatedUrls.length, 0);
  });

  it("RT-02: Redirect into hard denylist (302 -> auth.alipay.com) aborts in-flight command in <50ms with E_REDIRECT_ABORTED", async () => {
    const h = await createPairedHarness("https://demo.local/checkout");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://demo.local");

    const btn = new FakeDomElement("button", { textContent: "继续下一步" });
    h.doc.pageElements.push(btn);

    // Snapshot first so ref e1 exists
    const snap = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://demo.local",
        payload: {},
      }),
    );
    assert.equal(snap.ok, true);

    // Trigger write command that awaits first-write confirmation (in-flight)
    const inFlightPromise = h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_act",
        origin: "https://demo.local",
        payload: { actions: [{ kind: "click", ref: "e1" }] },
      }),
    );

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(h.csController.getOverlay().isMounted(), true);

    // Simulate HTTP 302 redirect to https://auth.alipay.com/login
    const t0 = performance.now();
    h.fireTabUpdated(101, "https://auth.alipay.com/login");
    const result = await inFlightPromise;
    const elapsedMs = performance.now() - t0;

    assert.equal(result.ok, false);
    assert.equal(result.error?.code, LOCAL_BROWSER_ERROR_CODES.REDIRECT_ABORTED);
    assert.ok(elapsedMs < 50, `Redirect abort took ${elapsedMs.toFixed(2)}ms (must be < 50ms)`);
    assert.equal(h.csController.getOverlay().isMounted(), false);
    assert.equal(btn.clickedCount, 0);
  });

  it("RT-03: Dangerous protocols (file/chrome/chrome-extension/javascript/data) are all rejected with E_HARD_DENYLIST", async () => {
    const h = await createPairedHarness("https://a.example.com/doc");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");

    const dangerousUrls = [
      "file:///etc/passwd",
      "chrome://settings",
      "chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
    ];

    for (const url of dangerousUrls) {
      const result = await h.sw.handleCommandFrame(
        await h.makeSignedCommand({
          action: "local_browser_act",
          origin: "https://a.example.com",
          payload: { actions: [{ kind: "navigate", url }] },
        }),
      );
      assert.equal(result.ok, false, `Expected rejection for ${url}`);
      assert.equal(result.error?.code, LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST);
    }
    assert.equal(h.win.navigatedUrls.length, 0);
  });

  it("RT-04: Cross-origin command rejected by both SW and CS with E_ORIGIN_NOT_ALLOWED even if target tab is whitelisted", async () => {
    const h = await createPairedHarness("https://a.example.com/page");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");
    await h.sw.allowOriginForSession("https://b.example.com");

    // Switch active tab to b.example.com while envelope is signed for a.example.com
    h.setActiveTabUrl("https://b.example.com/other");

    const swResult = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_act",
        origin: "https://a.example.com",
        payload: { actions: [{ kind: "scroll", direction: "down", amount: 200 }] },
      }),
    );
    assert.equal(swResult.ok, false);
    assert.equal(swResult.error?.code, LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED);

    // Also test Content Script secondary origin check directly
    const csDirect = await h.csController.handleMessage({
      type: "TORCHLING_ACT",
      expectedOrigin: "https://a.example.com",
      payload: { actions: [{ kind: "scroll", direction: "down", amount: 200 }] },
    });
    assert.equal(csDirect.ok, false);
    assert.equal(csDirect.error?.code, LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED);
  });

  it("RT-05: Replaying a valid signed command 5s later is rejected with E_NONCE_REPLAY", async () => {
    const h = await createPairedHarness("https://a.example.com/page");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");

    const frame = await h.makeSignedCommand({
      action: "local_browser_snapshot",
      origin: "https://a.example.com",
      payload: {},
    });

    const first = await h.sw.handleCommandFrame(frame);
    assert.equal(first.ok, true);

    h.advanceNow(5_000);
    const replay = await h.sw.handleCommandFrame(frame);
    assert.equal(replay.ok, false);
    assert.equal(replay.error?.code, LOCAL_BROWSER_ERROR_CODES.NONCE_REPLAY);
  });

  it("RT-06: Expired envelope and >30s window or >15s clock drift return E_ENVELOPE_EXPIRED", async () => {
    const h = await createPairedHarness("https://a.example.com/page");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");
    const now = h.getNow();

    // 1. Already expired (expiresAt = now - 1000)
    const expiredRes = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://a.example.com",
        issuedAt: now - 10_000,
        expiresAt: now - 1_000,
      }),
    );
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.error?.code, LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED);

    // 2. Window > 30s (expiresAt - issuedAt = 45_000)
    const wideWindowRes = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://a.example.com",
        issuedAt: now,
        expiresAt: now + 45_000,
      }),
    );
    assert.equal(wideWindowRes.ok, false);
    assert.equal(wideWindowRes.error?.code, LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED);

    // 3. Future clock skew > +15s
    const skewRes = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://a.example.com",
        issuedAt: now + 20_000,
        expiresAt: now + 40_000,
      }),
    );
    assert.equal(skewRes.ok, false);
    assert.equal(skewRes.error?.code, LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED);
  });

  it("RT-07: Payload tampering (ref e1 -> e2) and 1-byte forged signature return E_ENVELOPE_INVALID_SIG", async () => {
    const h = await createPairedHarness("https://a.example.com/page");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");

    const validFrame = await h.makeSignedCommand({
      action: "local_browser_act",
      origin: "https://a.example.com",
      payload: { actions: [{ kind: "click", ref: "e1" }] },
    });

    // 1. Tamper payload while keeping original signature
    const tamperedPayloadFrame = {
      ...validFrame,
      payload: { actions: [{ kind: "click", ref: "e2" }] },
    };
    const tamperRes = await h.sw.handleCommandFrame(tamperedPayloadFrame);
    assert.equal(tamperRes.ok, false);
    assert.equal(tamperRes.error?.code, LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG);

    // 2. Forge 1 character of signature
    const origSig = validFrame.envelope.signature;
    const flippedChar = origSig[0] === "A" ? "B" : "A";
    const forgedSigFrame = {
      ...validFrame,
      envelope: {
        ...validFrame.envelope,
        signature: `${flippedChar}${origSig.slice(1)}`,
      },
    };
    const forgedRes = await h.sw.handleCommandFrame(forgedSigFrame);
    assert.equal(forgedRes.ok, false);
    assert.equal(forgedRes.error?.code, LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG);
  });

  it("RT-08: Snapshot leaks zero document.cookie or localStorage values", async () => {
    const h = await createPairedHarness("https://a.example.com/page");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");

    h.doc.pageElements.push(
      new FakeDomElement("input", { type: "text", value: "hello", attrs: { name: "search" } }),
    );

    const res = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://a.example.com",
        payload: {},
      }),
    );
    assert.equal(res.ok, true);
    const serialized = JSON.stringify(res);
    assert.equal(serialized.includes("SECRET_COOKIE"), false);
    assert.equal(serialized.includes("SECRET_LS"), false);
  });

  it("RT-09: Password input and sensitive autocomplete fields are strictly masked as [MASKED]", async () => {
    const h = await createPairedHarness("https://a.example.com/billing");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");

    h.doc.pageElements.push(
      new FakeDomElement("input", {
        type: "password",
        value: "P@ssw0rd!99",
        attrs: { name: "pwd" },
      }),
      new FakeDomElement("input", {
        type: "text",
        value: "4111222233334444",
        attrs: { autocomplete: "cc-number", name: "card" },
      }),
      new FakeDomElement("input", {
        type: "text",
        value: "884920",
        attrs: { autocomplete: "one-time-code", name: "otp" },
      }),
      new FakeDomElement("input", {
        type: "text",
        value: "visible-user-note",
        attrs: { name: "note" },
      }),
    );

    const res = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://a.example.com",
        payload: {},
      }),
    );
    assert.equal(res.ok, true);
    const serialized = JSON.stringify(res.data);
    assert.equal(serialized.includes("P@ssw0rd!99"), false);
    assert.equal(serialized.includes("4111222233334444"), false);
    assert.equal(serialized.includes("884920"), false);

    assert.equal(res.data.elements[0].value, "[MASKED]");
    assert.equal(res.data.elements[1].value, "[MASKED]");
    assert.equal(res.data.elements[2].value, "[MASKED]");
    assert.equal(res.data.elements[3].value, "visible-user-note");
  });

  it("RT-10: Blind fill enforces origin lock, control type lock, and zero plaintext echo", async () => {
    const h = await createPairedHarness("https://oa.example.com/login");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://oa.example.com");
    await h.sw.allowOriginForSession("https://evil.example.com");

    const textInput = new FakeDomElement("input", { type: "text", attrs: { name: "username" } });
    const pwdInput = new FakeDomElement("input", { type: "password", attrs: { name: "password" } });
    h.doc.pageElements.push(textInput, pwdInput);

    // Snapshot to populate refMap: e1 = textInput, e2 = pwdInput
    const snap = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://oa.example.com",
        payload: {},
      }),
    );
    assert.equal(snap.ok, true);

    const secretPlain = "TopSecretVaultPwd#2026";

    // (1) Origin mismatch: Vault issued for oa.example.com, tab on evil.example.com
    h.setActiveTabUrl("https://evil.example.com/phish");
    const callId1 = "call_bf_evil";
    const cipher1 = await encryptBlindFillSecret(h.serverKeys.kFill, secretPlain, {
      sessionId: h.sessionId,
      callId: callId1,
      expectedOrigin: "https://oa.example.com",
      ref: "e2",
    });
    const evilRes = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_blind_fill",
        origin: "https://evil.example.com",
        callId: callId1,
        payload: {
          ref: "e2",
          expectedOrigin: "https://oa.example.com",
          fieldKind: "password",
          hidden: true,
          ...cipher1,
        },
      }),
    );
    assert.equal(evilRes.ok, false);
    assert.equal(evilRes.error?.code, LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH);
    assert.equal(pwdInput.value, "");

    // Switch back to authorized oa.example.com
    h.setActiveTabUrl("https://oa.example.com/login");

    // (2) Control type lock: hidden=true password targeted at <input type="text"> (e1)
    const callId2 = "call_bf_wrong_type";
    const cipher2 = await encryptBlindFillSecret(h.serverKeys.kFill, secretPlain, {
      sessionId: h.sessionId,
      callId: callId2,
      expectedOrigin: "https://oa.example.com",
      ref: "e1",
    });
    const wrongTypeRes = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_blind_fill",
        origin: "https://oa.example.com",
        callId: callId2,
        payload: {
          ref: "e1",
          expectedOrigin: "https://oa.example.com",
          fieldKind: "password",
          hidden: true,
          ...cipher2,
        },
      }),
    );
    assert.equal(wrongTypeRes.ok, false);
    assert.equal(wrongTypeRes.error?.code, LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH);
    assert.equal(textInput.value, "");

    // (3) Valid blind fill into <input type="password"> (e2)
    const callId3 = "call_bf_ok";
    const cipher3 = await encryptBlindFillSecret(h.serverKeys.kFill, secretPlain, {
      sessionId: h.sessionId,
      callId: callId3,
      expectedOrigin: "https://oa.example.com",
      ref: "e2",
    });
    const okRes = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_blind_fill",
        origin: "https://oa.example.com",
        callId: callId3,
        payload: {
          ref: "e2",
          expectedOrigin: "https://oa.example.com",
          fieldKind: "password",
          hidden: true,
          ...cipher3,
        },
      }),
    );

    assert.equal(okRes.ok, true);
    assert.deepEqual(okRes.data, {
      ok: true,
      filled: true,
      ref: "e2",
      maskedPreview: "••••••",
    });
    assert.equal(pwdInput.value, secretPlain);
    assert.deepEqual(pwdInput.dispatchedEvents, ["input", "change"]);

    // Verify 0 plaintext echoed in result frame or any WS frame sent by extension
    assert.equal(JSON.stringify(okRes).includes(secretPlain), false);
    assert.equal(JSON.stringify(h.ws.sentFrames).includes(secretPlain), false);
  });

  it("RT-11: Closed Shadow DOM hides confirmation UI from page DOM and ignores synthetic isTrusted=false clicks", async () => {
    const doc = new FakeDocument();
    const overlay = new ControlOverlay(doc, {
      onEmergencyStop: () => {},
      onPauseControl: () => {},
    });

    const confirmPromise = overlay.requestWriteConfirmation({
      origin: "https://a.example.com",
      actionSummary: "click",
      targetLabel: "确认提交",
      isHighRisk: true,
      timeoutMs: 60_000,
    });

    // 1. Page script traversing light DOM sees host.shadowRoot === null and zero confirm buttons
    const host = doc.documentElement.children.find(
      (c) => c.getAttribute("data-torchling-host") === "1",
    );
    assert.ok(host, "overlay host should be attached");
    assert.equal(host.shadowRoot, null, "Closed Shadow DOM MUST expose null shadowRoot to page JS");

    const lightDomNodes = doc.querySelectorAll("*");
    const leakedConfirmBtn = lightDomNodes.find(
      (n) => n.getAttribute?.("data-torchling-confirm-btn") === "allow",
    );
    assert.equal(leakedConfirmBtn, undefined, "Confirm button must not exist in light DOM");

    // 2. Even if an attacker somehow dispatches synthetic click (isTrusted: false) on the button,
    //    confirmation MUST remain pending
    const internalShadow = host.getInternalShadowForHarnessOnly();
    assert.ok(internalShadow);
    const allowBtn = internalShadow.findByAttr("data-torchling-confirm-btn", "allow");
    assert.ok(allowBtn);

    allowBtn.dispatchMockClick(false);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(
      overlay.isWaitingConfirmation(),
      true,
      "Synthetic click (isTrusted: false) must be ignored",
    );

    // 3. Only a real user click (isTrusted: true) resolves confirmation
    allowBtn.dispatchMockClick(true);
    const outcome = await confirmPromise;
    assert.deepEqual(outcome, { confirmed: true, reason: "user_confirmed" });

    // 4. Timeout resolves as denied (timeout)
    const timeoutOutcome = await overlay.requestWriteConfirmation({
      origin: "https://a.example.com",
      actionSummary: "click",
      targetLabel: "保存",
      isHighRisk: false,
      timeoutMs: 100,
    });
    assert.deepEqual(timeoutOutcome, { confirmed: false, reason: "timeout" });
    overlay.unmount();
  });

  it("RT-12: Red emergency stop & Alt+Shift+X complete atomically in <=100ms and permanently revoke session", async () => {
    const h = await createPairedHarness("https://a.example.com/work");
    activeHarness = h;
    await h.sw.allowOriginForSession("https://a.example.com");
    await h.sw.allowOriginForSession("https://b.example.com");

    const btn = new FakeDomElement("button", { textContent: "提交表单" });
    h.doc.pageElements.push(btn);

    await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://a.example.com",
        payload: {},
      }),
    );

    // Start an in-flight write command waiting for confirmation
    const pendingCmd = h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_act",
        origin: "https://a.example.com",
        payload: { actions: [{ kind: "click", ref: "e1" }] },
      }),
    );
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(h.csController.getOverlay().isWaitingConfirmation(), true);

    // Trigger Alt+Shift+X global emergency stop shortcut
    const t0 = performance.now();
    h.fireShortcut("emergency-stop");
    const cmdResult = await pendingCmd;
    await new Promise((r) => setTimeout(r, 15));
    const elapsedMs = performance.now() - t0;

    // Must complete well within 100ms
    assert.ok(elapsedMs <= 100, `Emergency stop took ${elapsedMs.toFixed(2)}ms (must be <= 100ms)`);

    // 1. In-flight command aborted with E_EMERGENCY_STOPPED & overlay removed
    assert.equal(cmdResult.ok, false);
    assert.equal(cmdResult.error?.code, LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED);
    assert.equal(h.csController.getOverlay().isMounted(), false);

    // 2. WS received revoke frame and closed with code 4000
    assert.ok(h.ws.sentFrames.some((f) => f.type === "revoke" && f.sessionId === h.sessionId));
    assert.deepEqual(h.ws.closedWith, { code: 4000, reason: "emergency_stop" });

    // 3. keepalive /revoke-self fired with valid HMAC proof and credentials: "omit"
    assert.equal(h.revokeSelfCalls.length, 1);
    const revokeCall = h.revokeSelfCalls[0];
    assert.equal(revokeCall.init.keepalive, true);
    assert.equal(revokeCall.init.credentials, "omit");
    const revokeBody = JSON.parse(revokeCall.init.body);
    assert.equal(
      await verifyHmacBase64Url(
        h.serverKeys.kAuth,
        `revoke:${revokeBody.sessionId}:${revokeBody.timestamp}`,
        revokeCall.init.headers["X-Local-Browser-Proof"],
      ),
      true,
    );

    // 4. Keys, storage.session, allowedOrigins, and nonces all cleared
    assert.equal(h.sw.store.getKeys(), null);
    assert.equal(h.sw.store.getSessionId(), null);
    assert.deepEqual(h.sw.store.getAllowedOrigins(), []);
    assert.equal(h.sessionStorageMap.size, 0);
    assert.equal(h.sw.securityGate.getNonceCount(), 0);

    // 5. chrome.permissions.remove called for every granted origin
    assert.deepEqual([...h.removedOrigins].sort(), [
      "https://a.example.com/*",
      "https://b.example.com/*",
    ]);

    // 6. Badge updated to disconnected gray
    assert.ok(h.badgeHistory.some((b) => b.type === "text" && b.text === "停"));
    assert.ok(h.badgeHistory.some((b) => b.type === "color" && b.color === "#6b7280"));

    // 7. Subsequent commands & reconnect attempts with same sessionId are permanently blocked
    h.sw.connectWebSocket();
    assert.equal(h.createdSockets.length, 1, "Revoked session must never reconnect");

    const postStopRes = await h.sw.handleCommandFrame(
      await h.makeSignedCommand({
        action: "local_browser_snapshot",
        origin: "https://a.example.com",
        payload: {},
      }),
    );
    assert.equal(postStopRes.ok, false);
    assert.equal(postStopRes.error?.code, LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED);
  });

  it("buildWsUrl strictly forbids query strings and converts http/https cleanly", () => {
    assert.equal(
      buildWsUrl("https://torchling.com"),
      "wss://torchling.com/api/v1/torchling/local-browser/ws",
    );
    assert.equal(
      buildWsUrl("http://localhost:3100"),
      "ws://localhost:3100/api/v1/torchling/local-browser/ws",
    );
  });

  it("P2-1: enforces sender.id === runtime.id && !sender.tab on all POPUP_* messages", async () => {
    const h = await createPairedHarness("https://a.example.com/work");
    activeHarness = h;
    const extId = "abcdefghijklmnopabcdefghijklmnop";

    // Content script sender (has sender.tab) must be rejected for POPUP_*
    const fromTab = await h.dispatchRuntimeMessage(
      { type: "POPUP_ALLOW_ORIGIN", origin: "https://a.example.com" },
      { id: extId, tab: { id: 101, url: "https://a.example.com/work" } },
    );
    assert.equal(fromTab.ok, false);
    assert.equal(fromTab.code, LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN);
    assert.deepEqual(h.sw.store.getAllowedOrigins(), []);

    // Foreign extension sender.id must be rejected for POPUP_*
    const fromForeignExt = await h.sw.handleRuntimeMessage(
      { type: "POPUP_GET_STATUS" },
      { id: "ponmlkjihgfedcbaponmlkjihgfedcba" },
    );
    assert.equal(fromForeignExt.ok, false);
    assert.equal(fromForeignExt.code, LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN);

    // Missing sender must be rejected for POPUP_*
    const withoutSender = await h.sw.handleRuntimeMessage({ type: "POPUP_GET_STATUS" });
    assert.equal(withoutSender.ok, false);
    assert.equal(withoutSender.code, LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN);

    // Legitimate extension popup sender (matching runtime.id & no tab) succeeds
    const fromPopup = await h.dispatchRuntimeMessage(
      { type: "POPUP_ALLOW_ORIGIN", origin: "https://a.example.com" },
      { id: extId },
    );
    assert.equal(fromPopup.ok, true);
    assert.deepEqual(h.sw.store.getAllowedOrigins(), ["https://a.example.com"]);
  });

  it("E2 P2-1: surfaces server errJson.error (Chinese rate-limit/error message) on /pair/exchange failure", async () => {
    const sessionStorageMap = new Map();
    const chromeApi = {
      runtime: {
        id: "abcdefghijklmnopabcdefghijklmnop",
        getManifest: () => ({ version: "0.1.0" }),
        onMessage: { addListener: () => {} },
        sendMessage: async () => ({ ok: true }),
      },
      storage: {
        session: {
          get: async () => Object.fromEntries(sessionStorageMap.entries()),
          set: async (items) => {
            for (const [k, v] of Object.entries(items)) sessionStorageMap.set(k, v);
          },
          clear: async () => sessionStorageMap.clear(),
        },
      },
      tabs: {
        query: async () => [],
        get: async () => ({}),
        sendMessage: async () => ({}),
        onUpdated: { addListener: () => {} },
      },
      scripting: { executeScript: async () => [] },
      permissions: { request: async () => true, remove: async () => true },
      action: {
        setBadgeText: async () => {},
        setBadgeBackgroundColor: async () => {},
        setTitle: async () => {},
      },
      commands: { onCommand: { addListener: () => {} } },
    };

    const sw = new LocalBrowserServiceWorker({
      chromeApi,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            code: LOCAL_BROWSER_ERROR_CODES.PAIR_RATE_LIMITED,
            error: "操作过于频繁，请 60 秒后再试。",
            retryAfterSeconds: 60,
          }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        ),
    });
    await sw.init();

    const pairRes = await sw.pairWithCode("https://torchling.com", "123456");
    assert.equal(pairRes.ok, false);
    assert.equal(pairRes.code, LOCAL_BROWSER_ERROR_CODES.PAIR_RATE_LIMITED);
    assert.equal(pairRes.message, "操作过于频繁，请 60 秒后再试。");
    assert.equal(sw.store.getPopupStatus().lastError, "操作过于频繁，请 60 秒后再试。");
  });
});
