type Actor = {
  status: string;
  organization: string;
  type: string;
  principal: string;
  owner: string;
  platform: string;
  account: string;
  bot: string;
};
type Scope = {
  id: string;
  status: string;
  policyVersion: string;
  project: string;
  task: string;
  validFrom: number;
  expiresAt: number;
  operations: unknown;
  prohibitions: unknown;
} & Pick<Actor, "organization" | "principal" | "owner" | "platform" | "account" | "bot">;
export function checkProjectGrant(input: {
  actor: Actor;
  request: {
    grantId: string;
    project: string;
    task: string;
    resource: string;
    tool: string;
    action: string;
  };
  grant: Scope;
  policyVersion: string;
  now: number;
}): string;
