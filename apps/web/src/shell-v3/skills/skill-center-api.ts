import type { TorchSkillCatalog, TorchSkillDetail } from "@rakazo/contracts";

const url = "/api/v1/torchling/skill-center";

export async function requestSkillCenter<T>(
  space: string,
  query: string,
  signal?: AbortSignal,
  body?: unknown,
): Promise<T> {
  const response = await fetch(url + query, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: {
      ...(space ? { "x-rakazo-space-id": space } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw Error("技能中心暂时无法连接");
    throw error;
  });
  if (!response.ok || !value) throw new Error(value?.error ?? "技能中心暂时无法连接");
  return value;
}

export async function fetchSkillCatalog(space: string, signal?: AbortSignal) {
  const value = await requestSkillCenter<TorchSkillCatalog | TorchSkillCatalog["items"]>(
    space,
    "",
    signal,
  );
  if (Array.isArray(value)) return { items: value, canReview: false };
  return {
    items: Array.isArray(value.items) ? value.items : [],
    canReview: Boolean(value.canReview),
  };
}

export async function fetchSkillDetail(
  space: string,
  id: string,
  version: string,
  signal?: AbortSignal,
) {
  const value = await requestSkillCenter<TorchSkillDetail>(
    space,
    `?${new URLSearchParams({ id, version })}`,
    signal,
  );
  if (!value || typeof value !== "object" || !("item" in value) || !value.item) {
    throw new Error("技能详情暂时无法读取");
  }
  return value;
}

export async function fetchTrainedSkills(
  space: string,
  signal?: AbortSignal,
): Promise<{ skill: string; name: string }[]> {
  const response = await fetch("/api/v1/torchling/personal-skills", {
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: space ? { "x-rakazo-space-id": space } : {},
  });
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const value = parsed as
    | { items?: { skill: string; name: string }[] }
    | { skill: string; name: string }[]
    | null;
  if (!response.ok || !value) return [];
  if (Array.isArray(value)) return value.filter((row) => row?.skill && row?.name);
  return Array.isArray(value.items) ? value.items : [];
}
