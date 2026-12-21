import { notificationAvatarSource } from "@rakazo/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { BotAvatar } from "./bot-avatar.js";

// The web build emits same-origin PNG URLs; native clients keep the data URLs.
vi.mock("../../core/src/avatars/torchling-portraits.json", () => ({
  default: {
    roles: { planning: "/assets/portrait-base.png" },
    expressions: { thinking: "/assets/portrait-thinking.png" },
  },
}));

it("keeps the master portrait and overlays the live expression as separate browser images", () => {
  const bot = { id: "bot", avatarSet: "rakazo" as const, color: "#79B82A" };
  const render = (activity: "thinking" | "idle") =>
    renderToStaticMarkup(
      <BotAvatar
        identity={bot.id}
        color={bot.color}
        avatarSet={bot.avatarSet}
        activity={activity}
      />,
    );
  const idle = render("idle");
  expect(notificationAvatarSource(bot)).toBe("/assets/portrait-base.png");
  expect(idle).toContain('<image href="/assets/portrait-base.png"');
  expect(idle).not.toContain("portrait-thinking.png");
  const thinking = render("thinking");
  expect(thinking).toContain('href="/assets/portrait-base.png"');
  expect(thinking).toContain('href="/assets/portrait-thinking.png"');
  expect(thinking).not.toContain("data:image/");
});
