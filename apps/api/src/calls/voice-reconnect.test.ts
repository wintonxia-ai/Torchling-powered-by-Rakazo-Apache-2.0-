import { onError, os } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { SecretNotFoundError, SecretStoreUnavailableError } from "@rakazo/adapter-kit";
import * as adapters from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import * as db from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { handleRpcError } from "../rpc-errors.js";
import type { VoiceDeps } from "./voice.js";
import { persistVoiceCredential, toVoiceStatus, transcribeVoice } from "./voice.js";

const actor = { userId: "user", spaceId: "space" } as Actor;
const form = {
  provider: adapters.OPENAI_COMPATIBLE_VOICE_PROVIDER_ID,
  baseUrl: "http://100.64.0.10:8810",
  plaintext: "test-replacement",
};

function reconnect(failure: Error) {
  vi.spyOn(db, "findVoiceCredential").mockResolvedValue({
    id: "credential",
    secretId: "old",
    provider: form.provider,
  } as never);
  const verify = vi.fn().mockResolvedValue({ ok: false, message: "Rejected by fixture" });
  vi.spyOn(adapters, "createVoiceProvider").mockReturnValue({ verify } as never);
  const deps = {
    env: { mcpAllowPrivateEndpoint: true },
    prisma: { secret: { findFirst: vi.fn().mockResolvedValue({ id: "old", ciphertext: "test" }) } },
    secrets: { load: vi.fn().mockRejectedValue(failure) },
  } as unknown as VoiceDeps;
  return { verify, saving: persistVoiceCredential(deps, actor, form) };
}

it("verifies a complete replacement when the saved voice settings cannot be decrypted", async () => {
  const { verify, saving } = reconnect(new Error("Encrypted secret is malformed"));
  await expect(saving).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: "Rejected by fixture",
  });
  expect(verify).toHaveBeenCalledOnce();
});

it("does not overwrite voice settings when the store is temporarily unavailable", async () => {
  const outage = new SecretStoreUnavailableError();
  const { verify, saving } = reconnect(outage);
  await expect(saving).rejects.toMatchObject({ kind: "SERVICE_UNAVAILABLE", cause: outage });
  expect(verify).not.toHaveBeenCalled();
});

it("propagates unexpected read failures without attempting a replacement", async () => {
  const failure = new Error("unknown read failure");
  const { verify, saving } = reconnect(failure);
  await expect(saving).rejects.toBe(failure);
  expect(verify).not.toHaveBeenCalled();
});

const authenticationMessage = "service temporarily unable to authenticate to backend";

function saveFixture(company: boolean) {
  const row = {
    id: "credential",
    provider: form.provider,
    voiceId: "voice",
    speechModel: "",
    secretId: "old",
    ciphertext: "fixture",
  };
  vi.spyOn(db, "companyWorkspaceOrg").mockReturnValue(company ? "org" : undefined);
  const policy = vi.spyOn(db, "companyPolicyOrg").mockResolvedValue("org");
  const accountQuery = vi.spyOn(db, "findVoiceCredential").mockResolvedValue({
    ...row,
    isDefault: true,
    userId: actor.userId,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  });
  const companyQuery = vi.fn().mockResolvedValue([row]);
  const secretQuery = vi.fn().mockResolvedValue({ id: row.secretId, ciphertext: row.ciphertext });
  const load = vi.fn().mockResolvedValue(
    adapters.serializeOpenAiCompatibleVoiceSecret({ baseUrl: form.baseUrl }, undefined, {
      allowPrivate: true,
    }),
  );
  const put = vi.fn().mockResolvedValue({ id: "new", ciphertext: "new-fixture" });
  const verify = vi.fn().mockResolvedValue({ ok: true });
  vi.spyOn(adapters, "createVoiceProvider").mockReturnValue({ verify } as never);
  const update = vi.fn().mockResolvedValue(row);
  const remove = vi
    .spyOn(db, "deleteUnreferencedCredentialSecret")
    .mockResolvedValue(undefined as never);
  vi.spyOn(db, "selectVoicePreference").mockResolvedValue(undefined as never);
  const changeCompanyVoice = vi.fn(async (sql: TemplateStringsArray, ...args: unknown[]) => {
    expect(sql.join("?")).toContain("company_voice_change");
    expect(sql.join("?")).toContain("'connect'");
    expect(args).toEqual([
      "org",
      actor.userId,
      actor.spaceId,
      form.provider,
      row.voiceId,
      expect.any(String),
      "new",
      "new-fixture",
    ]);
    return [{ ok: true }];
  });
  const tx = {
    $executeRaw: update,
    $queryRaw: company ? changeCompanyVoice : vi.fn().mockResolvedValue([{ locked: 1 }]),
    secret: { create: vi.fn().mockResolvedValue({ id: "new" }) },
    userVoiceCredential: { findFirst: vi.fn().mockResolvedValue(row), update },
    spaceSettingOverride: { findUnique: vi.fn().mockResolvedValue(null) },
    userVoicePreference: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const transaction = vi.fn((work: (client: typeof tx) => Promise<unknown>) => work(tx));
  const isRemote = vi.fn().mockReturnValue(false);
  const deps = {
    env: { mcpAllowPrivateEndpoint: true },
    prisma: {
      $transaction: transaction,
      $queryRaw: companyQuery,
      secret: { findFirst: secretQuery },
    },
    secrets: { load, put, isRemote },
  } as unknown as VoiceDeps;
  const save = (signal?: AbortSignal) =>
    persistVoiceCredential(deps, actor, { ...form, voiceId: row.voiceId, signal });
  const intercept = vi.fn(handleRpcError);
  const rpc = new RPCHandler(
    { save: os.handler(() => save()) },
    {
      clientInterceptors: [onError((error, { path }) => intercept(error, path))],
    },
  );
  const submit = async () => {
    const { response } = await rpc.handle(
      new Request("https://api.example.test/rpc/save", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      { prefix: "/rpc" },
    );
    return {
      status: response?.status,
      body: await response?.json(),
      error: intercept.mock.calls[0]?.[0],
    };
  };
  const expectUnchanged = () => {
    expect(transaction).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(changeCompanyVoice).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  };
  return {
    query: company ? companyQuery : accountQuery,
    isRemote,
    secretQuery,
    policy,
    load,
    put,
    verify,
    update: company ? changeCompanyVoice : update,
    changeCompanyVoice,
    expectUnchanged,
    submit,
    save,
  };
}

describe.each(["personal", "company"])("%s voice reconnection", (scope) => {
  const fixture = () => saveFixture(scope === "company");

  it("does not mistake a query authentication failure for a damaged secret", async () => {
    const f = fixture();
    const error = new Error(authenticationMessage);
    f.query.mockRejectedValueOnce(error);
    const response = await f.submit();
    expect(response.status).toBe(500);
    expect(response.error).toBe(error);
    expect(f.load).not.toHaveBeenCalled();
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
    f.expectUnchanged();
  });

  it("does not treat a generic store authentication failure as permanent corruption", async () => {
    const f = fixture();
    const error = new Error(authenticationMessage);
    f.load.mockRejectedValueOnce(error);
    await expect(f.save()).rejects.toBe(error);
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
    f.expectUnchanged();
  });

  it("keeps a typed authentication outage retryable and skips all writes", async () => {
    const f = fixture();
    const outage = new SecretStoreUnavailableError(503, authenticationMessage);
    f.load.mockRejectedValueOnce(outage);
    const response = await f.submit();
    expect(response.status).toBe(503);
    expect(response.error).toMatchObject({ cause: outage });
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
    f.expectUnchanged();
  });

  it.each([new SecretNotFoundError(), new Error("Encrypted secret is malformed")])(
    "accepts a complete form for %s",
    async (error) => {
      const f = fixture();
      f.load.mockRejectedValueOnce(error);
      const response = await f.submit();
      expect(response.status).toBe(200);
      expect(f.verify).toHaveBeenCalledOnce();
      expect(f.put).toHaveBeenCalledOnce();
      expect(f.update).toHaveBeenCalledOnce();
    },
  );

  it("answers a failed secret write with HTTP 503 before the credential transaction", async () => {
    const f = fixture();
    const outage = new SecretStoreUnavailableError();
    f.put.mockRejectedValueOnce(outage);
    const response = await f.submit();
    expect(f.load).toHaveBeenCalledOnce();
    expect(f.verify).toHaveBeenCalledOnce();
    expect(f.put).toHaveBeenCalledOnce();
    f.expectUnchanged();
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ json: { code: "SERVICE_UNAVAILABLE", status: 503 } });
    expect(response.error).toHaveProperty("cause", outage);
  });
});

it("keeps a rejected company voice change forbidden even with a complete form", async () => {
  const f = saveFixture(true);
  f.changeCompanyVoice.mockResolvedValueOnce([{ ok: false }]);
  expect((await f.submit()).status).toBe(403);
  expect(f.changeCompanyVoice).toHaveBeenCalledOnce();
});

it("does not interpret an authorization failure as a missing enterprise secret", async () => {
  const f = saveFixture(true);
  const failure = new SecretNotFoundError();
  f.policy.mockResolvedValueOnce("org").mockRejectedValueOnce(failure);
  await expect(f.save()).rejects.toBe(failure);
  expect(f.load).not.toHaveBeenCalled();
  expect(f.verify).not.toHaveBeenCalled();
  expect(f.put).not.toHaveBeenCalled();
  f.expectUnchanged();
});

it("propagates even an exact decryption error message from a credential row query", async () => {
  const f = saveFixture(false);
  const failure = new Error("Encrypted secret is malformed");
  f.secretQuery.mockRejectedValueOnce(failure);
  await expect(f.save()).rejects.toBe(failure);
  expect(f.load).not.toHaveBeenCalled();
  expect(f.verify).not.toHaveBeenCalled();
  expect(f.put).not.toHaveBeenCalled();
  f.expectUnchanged();
});

it("preserves an unknown secret write error", async () => {
  const f = saveFixture(false);
  const error = new Error("unexpected write failure");
  f.put.mockRejectedValueOnce(error);
  await expect(f.save()).rejects.toBe(error);
  f.expectUnchanged();
});

it("does not accept a remote store's message as evidence of local decryption failure", async () => {
  const f = saveFixture(false);
  const error = new Error("Encrypted secret is malformed");
  f.isRemote.mockReturnValue(true);
  f.load.mockRejectedValueOnce(error);
  await expect(f.save()).rejects.toBe(error);
  expect(f.verify).not.toHaveBeenCalled();
  expect(f.put).not.toHaveBeenCalled();
  f.expectUnchanged();
});

it("keeps the caller's cancellation instead of translating it into a store outage", async () => {
  const f = saveFixture(true);
  const stop = new AbortController();
  const reason = new SecretStoreUnavailableError();
  f.put.mockImplementationOnce(async () => {
    stop.abort(reason);
    throw reason;
  });
  await expect(f.save(stop.signal)).rejects.toBe(reason);
  f.expectUnchanged();
});

it("preserves a company dictation-only connection and applies the tenant glossary after recognition", async () => {
  const localVoice = {
    stt: {
      origin: "http://127.0.0.1:18191",
      model: "qwen3-asr-0.6b",
      version: "1",
      credential: "company-stt",
    },
  } as const;
  const provider = form.provider;
  const verify = vi.fn().mockResolvedValue({ ok: true });
  const listVoices = vi.fn();
  const transcribe = vi.fn().mockResolvedValue({ text: "测试词" });
  const create = vi
    .spyOn(adapters, "createVoiceProvider")
    .mockReturnValue({ verify, listVoices, transcribe } as never);
  vi.spyOn(db, "companyWorkspaceOrg").mockReturnValue("org");
  vi.spyOn(db, "companyPolicyOrg").mockResolvedValue("org");
  const correct = vi
    .spyOn(db, "correctVoiceTranscript")
    .mockResolvedValue({ text: "试验专名", replacements: [{ from: "测试词", to: "试验专名" }] });
  const row = { provider, voiceId: "", speechModel: "", ciphertext: "sealed", secretId: "id" };
  const put = vi.fn().mockResolvedValue({ id: "id", ciphertext: "sealed" });
  const change = vi.fn().mockResolvedValue([{ ok: true }]);
  const deps = {
    env: { localVoice, mcpAllowPrivateEndpoint: false },
    prisma: {
      $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([row]),
      $transaction: vi.fn((work) => work({ $queryRaw: change })),
    },
    secrets: { put, load: vi.fn(async () => put.mock.calls[0]?.[0]) },
  } as unknown as VoiceDeps;
  const saved = await persistVoiceCredential(deps, actor, {
    provider,
    baseUrl: localVoice.stt.origin,
    voiceId: "",
    sttModel: localVoice.stt.model,
    transcriptionVocabulary: "炬灵，A/B、系统消息;焱盛",
    plaintext: "a".repeat(64),
  });
  expect(saved).toMatchObject({ voiceId: "", ttsModel: "", sttModel: localVoice.stt.model });
  expect(toVoiceStatus(saved)).toMatchObject({
    configured: true,
    ready: false,
    transcribe: true,
    voiceId: "",
  });
  expect(listVoices).not.toHaveBeenCalled();
  expect(change.mock.calls[0]?.[5]).toBe("");
  expect(create).toHaveBeenCalledWith(provider, { localVoice, allowPrivateEndpoint: false });
  expect(
    (await transcribeVoice(deps, actor, { audio: new Uint8Array([1]), mimeType: "audio/webm" }))
      .text,
  ).toBe("试验专名");
  expect(correct).toHaveBeenCalledWith(deps.prisma, actor, "测试词");
  const vocabulary = (key: string) =>
    adapters.parseOpenAiCompatibleVoiceSecret(key).transcriptionVocabulary;
  expect(vocabulary(put.mock.calls[0]![0])).toBe("炬灵，A/B、系统消息;焱盛");
  expect(vocabulary(transcribe.mock.calls[0]![0].apiKey)).toBe("炬灵、焱盛");
});
