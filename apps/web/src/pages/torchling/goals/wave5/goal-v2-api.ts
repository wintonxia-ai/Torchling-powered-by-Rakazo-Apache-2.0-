import {
  displayCode,
  displayText,
  WaveError,
  waveRequest,
} from "../../connected/wave5/schedule-work-api";

export type Milestone = {
  milestoneId: string;
  title: string;
  plannedLocalDate: string;
  spaceTz: string;
  dateVersion: number;
  reached?: boolean;
};
export type GoalFields = {
  spaceTimezone?: string;
  goalNo?: string;
  spaceId?: string;
  criteriaVersion?: number;
  allowedActions?: string[];
  canEdit?: boolean;
  isOwner?: boolean;
  dueLocalDate?: string;
  dueSpaceTz?: string;
  dateVersion?: number;
  milestones?: Milestone[];
  criteriaSummary?: string;
  missingCount?: number;
  restrictedCount?: number;
};
export type Evidence = {
  evidenceId: string;
  evidenceVersion: number;
  artifactName?: string;
  artifactVersion?: string;
  canWithdraw?: boolean;
  decision?: "passed" | "rejected";
  verificationId?: string;
  decisionVersion?: number;
  withdrawn?: boolean;
};
export type Criterion = {
  criterionId: string;
  criterionKey?: string;
  requiredWorkIds?: string[];
  title: string;
  evidenceRequirement: string;
  status?: "missing" | "restricted" | "pending" | "passed" | "rejected";
  evidenceRestricted?: boolean;
  evidence?: Evidence | null;
};
export type RequiredTask = {
  workId: string;
  taskNo?: string;
  title?: string;
  currentDeliveryId: string;
  reviewDecision: string;
  criteriaVersion: number;
};
export type CriterionDecision = {
  criterionId: string;
  evidenceId: string;
  evidenceVersion: number;
  verificationId: string;
  decisionVersion: number;
};
export type Manifest = {
  expectedGoalRevision: number;
  expectedCriteriaVersion: number;
  requiredTasks: RequiredTask[];
  criteriaDecisions: CriterionDecision[];
};
type Artifact = {
  artifactRef: string;
  artifactVersion: string;
  contentDigest: string;
  sourceWorkId?: string;
  sourceDeliveryId?: string;
  sourceCwfDeliveryId?: string;
  sourceDispatchId?: string;
  sourceAttemptId?: string;
  slotKey?: string;
};
export type Readiness = GoalFields & {
  goalId: string;
  goalRevision: number;
  criteriaVersion: number;
  criteria: Criterion[];
  requiredTasks: RequiredTask[];
  ready: boolean;
  requiredTasksReady?: boolean;
  threadId?: string;
  trustedThreadId?: string;
  supplementThreadId?: string;
  permissions?: string[];
  canComplete?: boolean;
  canSubmitEvidence?: boolean;
  canVerifyEvidence?: boolean;
  canReschedule?: boolean;
  canSupplement?: boolean;
  actorKind?: "human" | "bot";
  manifest?: Manifest;
  artifacts?: (Artifact & { name: string; sourceLabel?: string; taskNo?: string })[];
  availableArtifacts?: (Artifact & { name: string })[];
};
export type GoalSnapshot = {
  goalNo: string;
  goalRevision: number;
  previousGoalRevision: number;
  criteriaVersion: number;
  serverFullSetVerified: boolean;
  snapshotId: string;
  replayed: boolean;
};
export type GoalAddress = { spaceId: string; goalId: string };
const path = (a: GoalAddress) => `goals/${encodeURIComponent(a.goalId)}/`;
export async function getReadiness(a: GoalAddress, signal: AbortSignal) {
  type Item = Omit<Criterion, "status"> &
    Partial<Evidence> & { state: Criterion["status"] | "withdrawn" };
  const { items, ...r } = await waveRequest<Readiness & { items?: Item[] }>(
    `${path(a)}readiness`,
    a.spaceId,
    undefined,
    signal,
  );
  const manifest = r.manifest;
  const criteria =
    items?.map((i): Criterion => {
      const decision = manifest?.criteriaDecisions?.find((d) => d.criterionId === i.criterionId);
      const status = i.state === "withdrawn" ? "missing" : i.state;
      return {
        criterionId: i.criterionId,
        criterionKey: i.criterionKey,
        requiredWorkIds: i.requiredWorkIds,
        title: i.title,
        evidenceRequirement: i.evidenceRequirement,
        status,
        evidenceRestricted: i.evidenceRestricted,
        evidence:
          status !== "restricted" && status !== "missing" && i.evidenceId && i.evidenceVersion
            ? {
                evidenceId: i.evidenceId,
                evidenceVersion: i.evidenceVersion,
                canWithdraw: i.canWithdraw,
                artifactName: i.artifactName,
                artifactVersion: i.artifactVersion,
                ...(status === "passed" || status === "rejected" ? { decision: status } : {}),
                verificationId: i.verificationId ?? decision?.verificationId,
                decisionVersion: i.decisionVersion ?? decision?.decisionVersion,
              }
            : null,
      };
    }) ?? r.criteria;
  if (r.goalId !== a.goalId || (r.spaceId && r.spaceId !== a.spaceId) || !Array.isArray(criteria))
    throw new WaveError(403, "目标访问权限已变化。");
  return {
    ...r,
    threadId: r.trustedThreadId ?? r.supplementThreadId ?? r.threadId,
    artifacts: (r.artifacts ?? r.availableArtifacts ?? []).filter(
      (f) => !!f.artifactRef && !!f.artifactVersion && /^[0-9a-f]{64}$/.test(f.contentDigest),
    ),
    goalRevision: r.goalRevision ?? manifest?.expectedGoalRevision,
    criteriaVersion: r.criteriaVersion ?? manifest?.expectedCriteriaVersion,
    requiredTasks: r.requiredTasks ?? manifest?.requiredTasks ?? [],
    goalNo: displayCode(r.goalNo),
    criteria: criteria.map((c) =>
      restricted(c)
        ? {
            criterionId: c.criterionId,
            title: displayText(c.title),
            evidenceRequirement: displayText(c.evidenceRequirement),
            status: "restricted" as const,
          }
        : c,
    ),
  };
}
export function restricted(c: Criterion) {
  return c.evidenceRestricted === true || c.status === "restricted";
}
export function goalRights(r: Readiness) {
  const human = r.actorKind !== "bot";
  const has = (key: string) => (r.allowedActions ?? r.permissions)?.includes(key) === true;
  return {
    submit: r.canSubmitEvidence ?? has("goal_evidence_submit"),
    verify: human && (r.canVerifyEvidence ?? has("goal_evidence_verify")),
    complete: human && (r.canComplete ?? has("goal_complete")),
    reschedule: r.canReschedule ?? has("goal_schedule_write"),
    supplement: r.canSupplement ?? has("goal_supplement"),
  };
}
const positive = (n?: number) => !!n && Number.isSafeInteger(n) && n > 0;
export function completionManifest(r: Readiness): Manifest | null {
  if (
    r.ready !== true ||
    r.requiredTasksReady === false ||
    !r.criteria.length ||
    !goalRights(r).complete ||
    !positive(r.goalRevision) ||
    !positive(r.criteriaVersion)
  )
    return null;
  const tasks = r.manifest?.requiredTasks ?? r.requiredTasks;
  if (
    !Array.isArray(tasks) ||
    tasks.some(
      (t) =>
        !t.workId ||
        !t.currentDeliveryId ||
        t.reviewDecision !== "approve" ||
        !positive(t.criteriaVersion),
    ) ||
    new Set(tasks.map((t) => t.workId)).size !== tasks.length
  )
    return null;
  if (
    r.manifest &&
    (r.manifest.expectedGoalRevision !== r.goalRevision ||
      (r.requiredTasks &&
        (r.requiredTasks.length !== tasks.length ||
          r.requiredTasks.some(
            (t) =>
              !tasks.some(
                (v) =>
                  v.workId === t.workId &&
                  v.currentDeliveryId === t.currentDeliveryId &&
                  v.criteriaVersion === t.criteriaVersion &&
                  v.reviewDecision === t.reviewDecision,
              ),
          ))) ||
      r.manifest.expectedCriteriaVersion !== r.criteriaVersion ||
      !Array.isArray(r.manifest.criteriaDecisions) ||
      r.manifest.criteriaDecisions.length !== r.criteria.length)
  )
    return null;
  const criteriaDecisions: CriterionDecision[] = [];
  for (const c of r.criteria) {
    const e = c.evidence;
    if (
      restricted(c) ||
      c.status === "missing" ||
      c.status === "pending" ||
      c.status === "rejected" ||
      e?.withdrawn ||
      e?.decision === "rejected" ||
      !c.criterionId
    )
      return null;
    const decision =
      r.manifest?.criteriaDecisions.find((d) => d.criterionId === c.criterionId) ?? e;
    if (
      !decision?.verificationId ||
      !decision.evidenceId ||
      !positive(decision.evidenceVersion) ||
      !decision.decisionVersion ||
      !positive(decision.decisionVersion)
    )
      return null;
    if (
      e &&
      (e.evidenceId !== decision.evidenceId ||
        e.evidenceVersion !== decision.evidenceVersion ||
        e.verificationId !== decision.verificationId ||
        e.decisionVersion !== decision.decisionVersion)
    )
      return null;
    criteriaDecisions.push({
      criterionId: c.criterionId,
      evidenceId: decision.evidenceId,
      evidenceVersion: decision.evidenceVersion,
      verificationId: decision.verificationId,
      decisionVersion: decision.decisionVersion,
    });
  }
  if (new Set(criteriaDecisions.map((d) => d.criterionId)).size !== r.criteria.length) return null;
  return {
    expectedGoalRevision: r.goalRevision,
    expectedCriteriaVersion: r.criteriaVersion,
    requiredTasks: tasks.map(({ workId, currentDeliveryId, reviewDecision, criteriaVersion }) => ({
      workId,
      currentDeliveryId,
      reviewDecision,
      criteriaVersion,
    })),
    criteriaDecisions,
  };
}
export type EvidenceWrite =
  | (Artifact & { kind: "submit"; criterionId: string; criteriaVersion: number })
  | {
      kind: "withdraw";
      criterionId: string;
      evidenceId: string;
      evidenceVersion: number;
      criteriaVersion: number;
      reason: string;
    }
  | {
      kind: "verify";
      criterionId: string;
      evidenceId: string;
      evidenceVersion: number;
      criteriaVersion: number;
      decision: "passed" | "rejected";
      reason: string;
    }
  | {
      kind: "supplement";
      expectedRevision: number;
      threadId: string;
      diffSummary: string;
      expectedCriteriaVersion: number;
      criteria: {
        criterionKey: string;
        title: string;
        evidenceRequirement: string;
        requiredWorkIds: string[];
      }[];
      milestones?: { title: string; plannedLocalDate: string; spaceTz: string }[];
    };
export function writeEvidence(a: GoalAddress, input: EvidenceWrite, requestId: string) {
  const suffix =
    input.kind === "supplement"
      ? "supplements"
      : input.kind === "verify"
        ? "verifications"
        : input.kind === "withdraw"
          ? `evidence/${encodeURIComponent(input.evidenceId)}/withdraw`
          : "evidence";
  const uri = path(a) + suffix;
  if (input.kind === "withdraw") {
    const { reason, evidenceVersion } = input;
    return waveRequest(uri, a.spaceId, { reason, evidenceVersion }, undefined, requestId);
  }
  if (input.kind === "verify") {
    const { evidenceId, evidenceVersion, decision, reason } = input;
    return waveRequest(uri, a.spaceId, {
      requestId,
      evidenceId,
      evidenceVersion,
      decision,
      reason,
    });
  }
  const { kind, ...body } = input;
  return waveRequest(
    uri,
    a.spaceId,
    kind === "supplement" ? { requestId, ...body } : body,
    undefined,
    requestId,
  );
}
export async function completeGoal(a: GoalAddress, manifest: Manifest, requestId: string) {
  const result = await waveRequest<GoalSnapshot>(`${path(a)}complete`, a.spaceId, {
    requestId,
    ...manifest,
  });
  if (
    result.serverFullSetVerified !== true ||
    !result.snapshotId ||
    result.goalRevision !== manifest.expectedGoalRevision + 1 ||
    result.criteriaVersion !== manifest.expectedCriteriaVersion
  )
    throw Error("未取得完整快照，请刷新目标核对。");
  return result;
}
