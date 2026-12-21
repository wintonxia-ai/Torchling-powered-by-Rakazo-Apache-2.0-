import { expectLinearTime } from "@rakazo/contracts/test-timing";
import { expect, it } from "vitest";
import { usageModelKey, usageModelLabels } from "./usage-model-labels.js";

it("indexes a large history while preserving matching distinct row and filter labels", () => {
  const models = Array.from({ length: 100_000 }, (_, index) => ({
    provider: "alpha",
    model: `model-${String(index).padStart(6, "0")}`,
  }));
  const catalog = models.map((model) => ({
    provider: model.provider,
    id: model.model,
    label: "Shared model",
    providerName: "Alpha AI",
  }));
  expectLinearTime(() => {
    const labels = usageModelLabels(models, catalog, "Unlisted model");
    expect(labels.options).toHaveLength(models.length);
    expect(labels.byKey.get(usageModelKey(models[0]!))).toBe(labels.options[0]);
    expect(labels.options[0]?.label).toBe("1. Shared model (Alpha AI)");
    expect(labels.byKey.get(usageModelKey(models.at(-1)!))?.label).toBe(
      "100000. Shared model (Alpha AI)",
    );
  });
});

it("炬灵汇总优先展示目录名，兼容连接仅回退到可展示的模型名", () => {
  const p = "openai-compatible";
  const names = usageModelLabels(
    [],
    [{ provider: p, id: "custom-v1", label: "项目模型" }],
    "未知",
    true,
  );
  expect(names.labelsFor({ provider: p, model: "custom-v1" }).modelLabel).toBe("项目模型");
  expect(names.labelsFor({ provider: p, model: "deepseek-chat" }).modelLabel).toBe("deepseek-chat");
  expect(names.labelsFor({ provider: p, model: "https://invalid.test/model" }).modelLabel).toBe(
    "未知",
  );
  expect(names.labelsFor({ provider: "unknown", model: "other" }).modelLabel).toBe("未知");
});
