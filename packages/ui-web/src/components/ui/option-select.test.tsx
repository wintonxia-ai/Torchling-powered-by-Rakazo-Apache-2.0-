// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { OptionSelect } from "./option-select.js";

function Harness() {
  const [value, setValue] = useState("");
  return (
    <>
      <OptionSelect
        aria-label="Model"
        value={value}
        options={[
          { value: "", label: "Default" },
          { value: "a", label: "Alpha" },
        ]}
        onValueChange={setValue}
      />
      <output>{`[${value}]`}</output>
    </>
  );
}

async function choose(label: string) {
  const trigger = document.querySelector<HTMLElement>('[role="combobox"]');
  await act(async () => trigger?.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (entry) => entry.textContent === label,
  );
  await act(async () => option?.click());
}

it("keeps a long selected label in a shrinkable block with ellipsis", async () => {
  const label = "Long workspace name ".repeat(4).trim();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <OptionSelect
          aria-label="Workspace"
          value="org"
          options={[{ value: "org", label }]}
          onValueChange={() => {}}
        />,
      ),
    );
    const trigger = container.querySelector('[role="combobox"]')!;
    const value = trigger.querySelector('[data-slot="select-value"]')!;
    expect(value.textContent).toBe(label);
    expect([...value.classList]).toEqual(
      expect.arrayContaining(["block", "min-w-0", "flex-1", "truncate"]),
    );
    expect(trigger.className).not.toMatch(/select-value\]:(flex|line-clamp-1)\b/);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it("opens as a non-modal menu above dialog stacking", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => document.querySelector<HTMLElement>('[role="combobox"]')?.click());
    const popup = document.querySelector('[data-slot="select-content"]');
    expect(popup?.className).toContain("z-[80]");
    expect(popup?.closest("[data-slot='select-content']")).toBeTruthy();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it("shows and picks an option whose value is empty", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Harness />));
    const trigger = () => document.querySelector('[role="combobox"]')?.textContent;
    const output = () => document.querySelector("output")?.textContent;
    expect(trigger()).toContain("Default");
    await choose("Alpha");
    expect(output()).toBe("[a]");
    expect(trigger()).toContain("Alpha");
    await choose("Default");
    expect(output()).toBe("[]");
    expect(trigger()).toContain("Default");
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
