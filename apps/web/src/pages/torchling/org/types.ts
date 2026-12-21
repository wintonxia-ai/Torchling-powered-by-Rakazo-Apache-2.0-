export type Id = string;
export type ISO = string;

/** A tree node in the enterprise organization: the root, a department, or an AI org group. */
export type NodeKind = "root" | "dept" | "ai-org";

/** Department composition: who the department is made of. */
export type Composition = "human" | "mixed" | "ai";

export type MemberKind = "human" | "bot";

export interface OrgNode {
  id: Id;
  name: string;
  kind: NodeKind;
  composition: Composition;
  parentId: Id | null;
}

export interface OrgMember {
  id: Id;
  name: string;
  kind: MemberKind;
  role: string;
  /** Business position title set when placed in a department (human or Bot). */
  businessTitle?: string | null;
  /** The enterprise main Bot marker. */
  main?: boolean;
  /** Owning department, or null for members of the org root. */
  deptId: Id | null;
}

export interface OrgRoleHolder {
  id: Id;
  name: string;
  kind: MemberKind;
  main?: boolean;
  /** The holder's own role line, shown as a muted second line. */
  roleLabel: string;
}

export interface OrgRole {
  id: Id;
  title: string;
  duty: string;
  requirement: string;
  orgLabel: string;
  holder: OrgRoleHolder | null;
}

export interface AiOrg {
  id: Id;
  name: string;
  members: readonly OrgMember[];
}

export interface OrgStructure {
  orgId: Id;
  orgName: string;
  /** Monotonic organization-structure revision used for optimistic writes. */
  revision?: number;
  nodes: readonly OrgNode[];
  members: readonly OrgMember[];
  aiOrgs: readonly AiOrg[];
  roles: readonly OrgRole[];
}

export interface NodeAddInput {
  parentId: Id;
  requestId: string;
  /** Adding a department: trimmed name and composition. */
  name?: string;
  composition?: Composition;
  /** Moving an existing member or Bot: its kind and underlying id. */
  memberKind?: MemberKind;
  memberId?: Id;
  role?: string;
}

export interface NodeAdjustInput {
  nodeId: Id;
  name: string;
  parentId: Id;
  composition?: Composition;
  expectedRevision: number;
  requestId: string;
}

export interface NodeDeleteInput {
  nodeId: Id;
  expectedRevision: number;
  requestId: string;
}

export interface NodeChange {
  nodeId: Id;
  revision: number;
  replayed: boolean;
}

export interface TeamPrepareInput {
  teamId: Id;
  nextLeaderId: Id;
  expectedRevision: number;
  expectedGrantRevision: number;
}

export interface TeamConfirmInput {
  confirmationId: Id;
  confirm: true;
}

/** Owner transfer (A03-3): after confirmation the old owner's confirmations stop counting. */
export interface OwnerTransferInput {
  orgId: Id;
  newOwnerId: Id;
  expectedRevision: number;
  requestId: string;
  expectedGrantRevision: number;
}

export interface OwnerTransferResult {
  orgId: Id;
  newOwnerId: Id;
  newOwnerName: string;
  grantRevision: number;
  effectiveAt: ISO;
  revision: number;
  /** Old confirmations and orders stop counting at the effective moment. */
  oldConfirmInvalidated: true;
  /** In-flight task history stays readable. */
  historyKept: true;
  /** The new owner does not inherit the predecessor's private memory. */
  memoryInherited: false;
  replayed: boolean;
}
