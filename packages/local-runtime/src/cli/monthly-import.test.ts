import { mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { importMonthly, monthlyDirectory } from "./monthly-import.js";

it("validates all local rows before submitting an authenticated batch", async () => {
  const send = vi.fn(async () => ({ ok: true }));
  const row = {
    orderNo: "001",
    subOrderNo: "",
    payTime: "2026-01-01 00:00:00",
    product: "笔",
    category: "",
    merchant: "商店",
    paid: "2.00",
    refund: "1.00",
    amount: "1.00",
    status: "成功",
    key: "a".repeat(64),
  };
  await expect(importMonthly("buy", [row, { ...row, phone: "private" }], send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  await importMonthly("buy", [row], send);
  expect(send).toHaveBeenCalledWith("/api/v1/torchling/public-bots/buy/ledger", {
    action: "import",
    rows: [row],
  });
});

it("scans only stable top-level exports, sends cleaned rows once and stops on abort", async () => {
  const dir = await mkdtemp(join(tmpdir(), "torchling-bills-"));
  const file = join(dir, "month.csv");
  const sub = join(dir, "sub");
  const raw = "本机原始凭证";
  await mkdir(sub);
  await writeFile(file, raw);
  await writeFile(join(sub, "month.csv"), raw);
  await writeFile(join(dir, "~$temp.xlsx"), raw);
  try {
    const send = vi.fn(async () => ({ receipts: [] }));
    const decode = vi.fn(() => ({
      rows: [
        {
          orderNo: "0001",
          subOrderNo: "",
          payTime: "2026-01-02 10:00:00",
          product: "纸",
          category: "",
          merchant: "店铺",
          paid: "3.00",
          refund: "0.00",
          amount: "3.00",
          status: "成功",
          key: "a".repeat(64),
        },
      ],
    }));
    const sync = await monthlyDirectory(dir, "buy", decode, send);
    expect(await sync.scan()).toEqual({ files: 0, rows: 0, failed: 0 });
    expect(await sync.scan()).toEqual({ files: 1, rows: 1, failed: 0 });
    await sync.scan();
    expect(decode).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls)).not.toContain(raw);
    expect(await readFile(file, "utf8")).toBe(raw);
    await writeFile(file, "已更新");
    await sync.scan();
    send.mockRejectedValueOnce(new Error("offline"));
    expect(await sync.scan()).toEqual({ files: 0, rows: 0, failed: 1 });
    expect(await sync.scan()).toEqual({ files: 1, rows: 1, failed: 0 });
    const stop = new AbortController();
    await sync.watch(stop.signal, () => stop.abort());
    expect(send).toHaveBeenCalledTimes(3);
  } finally {
    await unlink(join(sub, "month.csv"));
    await unlink(join(dir, "~$temp.xlsx"));
    await unlink(file);
    await rmdir(sub);
    await rmdir(dir);
  }
});
