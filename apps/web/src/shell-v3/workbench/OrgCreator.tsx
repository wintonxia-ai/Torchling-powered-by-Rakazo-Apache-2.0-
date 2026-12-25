import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import { organizationCreator } from "@rakazo/contracts/stage-a";
import { Button } from "@rakazo/ui-web";
import {
  composerDraftKey,
  readComposerDraft,
  replaceComposerDraft,
} from "../../lib/composer/composer-draft";

const { id, name, description } = organizationCreator;
const command = `/${name}`;

export function withOrgCreator(skills: AgentSkillCatalogEntry[]) {
  return [
    { id, name, description, source: "builtin" as const, readOnly: true },
    ...skills.filter((s) => s.id !== id && s.name.trim().toLowerCase() !== name),
  ];
}

export function OrgCreator({
  botId,
  openChat,
}: {
  botId: string;
  openChat: () => void;
  showCommand?: boolean;
}) {
  function open() {
    const key = composerDraftKey({ botId });
    if (!readComposerDraft(key)) replaceComposerDraft(key, `${command}\n`, []);
    openChat();
  }
  return (
    <Button type="button" variant="ghost" size="sm" title="在工作台一键起草 AI 组织" onClick={open}>
      用主 Bot 起草 AI 组织
    </Button>
  );
}
