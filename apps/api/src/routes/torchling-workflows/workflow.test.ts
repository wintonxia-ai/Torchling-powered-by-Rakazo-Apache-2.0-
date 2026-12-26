// V1.4 §5.3, in published order. Keep the samples independent of response builders.
const samples = [
  {
    canCreate: true,
    isEnterpriseAdmin: true,
    spaces: [
      {
        spaceId: "spc_product_01",
        spaceKind: "ai_org",
        partyKey: "ai/11111111-1111-4111-8111-111111111101",
        name: "产品规划中心",
        ownerId: "user_admin",
        ownerName: "夏总",
        ownedByMe: true,
        assignees: [{ kind: "bot", id: "bot_pm_lead", name: "产品主 Bot", isLeader: true }],
      },
      {
        spaceId: "spc_dev_02",
        spaceKind: "ai_org",
        partyKey: "ai/11111111-1111-4111-8111-111111111102",
        name: "研发交付中心",
        ownerId: "user_admin",
        ownerName: "夏总",
        ownedByMe: true,
        assignees: [{ kind: "bot", id: "bot_dev_lead", name: "架构主 Bot", isLeader: true }],
      },
      {
        spaceId: "spc_legal_03",
        spaceKind: "ai_org",
        partyKey: "ai/11111111-1111-4111-8111-111111111103",
        name: "法务合规中心",
        ownerId: "user_admin",
        ownerName: "夏总",
        ownedByMe: true,
        assignees: [{ kind: "bot", id: "bot_legal_lead", name: "合规主 Bot", isLeader: true }],
      },
      {
        spaceId: "spc_ops_04",
        spaceKind: "ai_org",
        partyKey: "ai/11111111-1111-4111-8111-111111111104",
        name: "交付验收中心",
        ownerId: "user_admin",
        ownerName: "夏总",
        ownedByMe: true,
        assignees: [{ kind: "bot", id: "bot_ops_lead", name: "验收主 Bot", isLeader: true }],
      },
    ],
    flows: [
      {
        id: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1",
        name: "产品需求到联合交付跨组织流",
        description: "产品规划拆分后并行进入研发与法务，双路汇聚完成最终验收",
        status: "active",
        authVersion: 1,
        layoutRevision: 1,
        graphDigest: "00ae4bc1da4bf073c564fc0eea8b9eb5c6047827ba128255d51c8ec378a2e055",
        involvedSpaceIds: ["spc_dev_02", "spc_legal_03", "spc_ops_04", "spc_product_01"],
        consents: [
          {
            spaceId: "spc_product_01",
            decision: "approved",
            signerName: "夏总",
            signerAuthority: "enterprise_admin",
            signedAt: "2026-12-18T05:50:00.000Z",
          },
          {
            spaceId: "spc_dev_02",
            decision: "approved",
            signerName: "夏总",
            signerAuthority: "enterprise_admin",
            signedAt: "2026-12-18T05:50:00.000Z",
          },
          {
            spaceId: "spc_legal_03",
            decision: "approved",
            signerName: "夏总",
            signerAuthority: "enterprise_admin",
            signedAt: "2026-12-18T05:50:00.000Z",
          },
          {
            spaceId: "spc_ops_04",
            decision: "approved",
            signerName: "夏总",
            signerAuthority: "enterprise_admin",
            signedAt: "2026-12-18T05:50:00.000Z",
          },
        ],
        pendingSpaces: [],
        myPendingSpaces: [],
        activeGrantCount: 4,
        permissions: {
          canEdit: true,
          canEnable: true,
          canConfirmPeer: false,
          canRejectPeer: false,
          canPause: true,
          canStart: true,
          canViewAudit: true,
        },
        graph: {
          nodes: [
            {
              nodeId: "n_intake",
              title: "需求立项与拆分",
              spaceId: "spc_product_01",
              spaceKind: "ai_org",
              spaceName: "产品规划中心",
              partyKey: "ai/11111111-1111-4111-8111-111111111101",
              assigneeBotId: "bot_pm_lead",
              assigneeUserId: null,
              assigneeLabel: "产品主 Bot",
              duty: "明确客户需求、范围与验收标准",
              joinMode: "all",
              initiatorPolicy: { mode: "start_space_members", principalIds: [] },
              x: 64,
              y: 176,
            },
            {
              nodeId: "n_dev",
              title: "研发方案与实现",
              spaceId: "spc_dev_02",
              spaceKind: "ai_org",
              spaceName: "研发交付中心",
              partyKey: "ai/11111111-1111-4111-8111-111111111102",
              assigneeBotId: "bot_dev_lead",
              assigneeUserId: null,
              assigneeLabel: "架构主 Bot",
              duty: "完成架构设计、编码与自测交付",
              joinMode: "all",
              initiatorPolicy: null,
              x: 368,
              y: 80,
            },
            {
              nodeId: "n_legal",
              title: "法务合规审查",
              spaceId: "spc_legal_03",
              spaceKind: "ai_org",
              spaceName: "法务合规中心",
              partyKey: "ai/11111111-1111-4111-8111-111111111103",
              assigneeBotId: "bot_legal_lead",
              assigneeUserId: null,
              assigneeLabel: "合规主 Bot",
              duty: "核查隐私条款与对外交付合规性",
              joinMode: "all",
              initiatorPolicy: null,
              x: 368,
              y: 272,
            },
            {
              nodeId: "n_accept",
              title: "联合交付验收",
              spaceId: "spc_ops_04",
              spaceKind: "ai_org",
              spaceName: "交付验收中心",
              partyKey: "ai/11111111-1111-4111-8111-111111111104",
              assigneeBotId: "bot_ops_lead",
              assigneeUserId: null,
              assigneeLabel: "验收主 Bot",
              duty: "汇总研发与法务结论并完成最终交付",
              joinMode: "all",
              initiatorPolicy: null,
              x: 672,
              y: 176,
            },
          ],
          edges: [
            {
              edgeId: "e_intake_dev",
              fromNodeId: "n_intake",
              toNodeId: "n_dev",
              contract: "交付经确认的需求说明书与验收口径",
              allowedFields: ["artifact_ref", "objective", "title"],
              requireReview: false,
              conditionLabel: "技术实现分支",
              grantActive: true,
            },
            {
              edgeId: "e_intake_legal",
              fromNodeId: "n_intake",
              toNodeId: "n_legal",
              contract: "提交涉外与隐私合规审查摘要",
              allowedFields: ["summary", "title"],
              requireReview: false,
              conditionLabel: "合规复核分支",
              grantActive: true,
            },
            {
              edgeId: "e_dev_accept",
              fromNodeId: "n_dev",
              toNodeId: "n_accept",
              contract: "交付构建产物与测试结论",
              allowedFields: ["artifact_ref", "summary", "title"],
              requireReview: true,
              conditionLabel: "",
              grantActive: true,
            },
            {
              edgeId: "e_legal_accept",
              fromNodeId: "n_legal",
              toNodeId: "n_accept",
              contract: "提交合规放行意见",
              allowedFields: ["summary", "title"],
              requireReview: false,
              conditionLabel: "",
              grantActive: true,
            },
          ],
        },
        activeRuns: [
          {
            id: "cccccccc-1111-4111-8111-ccccccccccc1",
            title: "炬灵 3.0 官网改版联合交付",
            state: "running",
            pauseReason: null,
            workflowAuthVersion: 1,
            activeNodeIds: ["n_dev", "n_legal"],
            completedNodeIds: ["n_intake"],
            startedByName: "夏总",
            startedAt: "2026-12-18T06:00:00.000Z",
            revision: 2,
            artifactVersion: 1,
            canRevokeArtifact: true,
            deliveries: [
              {
                deliveryId: "eeeeeeee-1111-4111-8111-eeeeeeeeeee1",
                edgeId: "e_intake_dev",
                fromNodeId: "n_intake",
                toNodeId: "n_dev",
                targetSpaceId: "spc_dev_02",
                deliveryState: "delivered",
                approvalState: "not_required",
                deliveredPayload: {
                  title: "炬灵 3.0 官网改版联合交付",
                  objective: "完成桌面与移动端首屏改版并达标对比度",
                  artifactRef: "art_spec_v1",
                },
              },
              {
                deliveryId: "eeeeeeee-1111-4111-8111-eeeeeeeeeee2",
                edgeId: "e_intake_legal",
                fromNodeId: "n_intake",
                toNodeId: "n_legal",
                targetSpaceId: "spc_legal_03",
                deliveryState: "delivered",
                approvalState: "not_required",
                deliveredPayload: {
                  title: "炬灵 3.0 官网改版联合交付",
                  summary: "涉及官网隐私政策与用户协议更新摘要",
                },
              },
            ],
            availableActions: [
              {
                kind: "advance",
                edgeId: "e_dev_accept",
                fromNodeId: "n_dev",
                toNodeId: "n_accept",
                toNodeTitle: "联合交付验收",
                requiresReview: true,
              },
              {
                kind: "advance",
                edgeId: "e_legal_accept",
                fromNodeId: "n_legal",
                toNodeId: "n_accept",
                toNodeTitle: "联合交付验收",
                requiresReview: false,
              },
            ],
          },
        ],
        updatedAt: "2026-12-18T05:50:00.000Z",
      },
    ],
  },
  {
    request: {
      action: "create",
      name: "售前方案到技术评审流",
      description: "售前提交脱敏客户背景，技术方案团队完成可行性评估",
      publishImmediately: true,
      graph: {
        nodes: [
          {
            nodeId: "n_sales",
            title: "售前需求提报",
            spaceId: "spc_sales_05",
            spaceKind: "ai_org",
            partyKey: "ai/22222222-2222-4222-8222-222222222205",
            assigneeBotId: "bot_sales_lead",
            assigneeUserId: null,
            duty: "整理客户背景与报价范围",
            joinMode: "all",
            initiatorPolicy: { mode: "designated_principals", principalIds: ["user_alice"] },
            x: 80,
            y: 160,
          },
          {
            nodeId: "n_solution",
            title: "技术方案评审",
            spaceId: "spc_solution_06",
            spaceKind: "ai_org",
            partyKey: "ai/22222222-2222-4222-8222-222222222206",
            assigneeBotId: "bot_solution_lead",
            assigneeUserId: null,
            duty: "输出可行性评估与工期报价",
            joinMode: "all",
            initiatorPolicy: null,
            x: 400,
            y: 160,
          },
        ],
        edges: [
          {
            edgeId: "e_sales_solution",
            fromNodeId: "n_sales",
            toNodeId: "n_solution",
            contract: "提交脱敏后的客户需求与交付目标",
            allowedFields: ["objective", "title"],
            requireReview: true,
            conditionLabel: "",
          },
        ],
      },
    },
    response: {
      status: 200,
      flowId: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2",
      workflowStatus: "pending_peer",
      authVersion: 1,
      layoutRevision: 1,
      graphDigest: "6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941",
      activeGrantCount: 0,
      pendingSpaceIds: ["spc_solution_06"],
      peerExpiresAt: "2026-12-25T06:00:00.000Z",
      message: "流程已提交，待「技术方案中心」负责人一键确认后自动启用并生效跨空间授权",
    },
  },
  {
    request: {
      action: "confirm_peer",
      flowId: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2",
      authVersion: 1,
      graphDigest: "6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941",
      spaceIds: ["spc_solution_06"],
    },
    response: {
      status: 200,
      flowId: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2",
      workflowStatus: "active",
      authVersion: 1,
      layoutRevision: 1,
      graphDigest: "6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941",
      activeGrantCount: 1,
      pendingSpaceIds: [],
      message: "已确认启用流程，对应 1 条跨空间协作连线授权已生效",
    },
  },
  {
    request: {
      action: "pause",
      flowId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1",
      authVersion: 1,
      layoutRevision: 1,
    },
    response: {
      status: 200,
      flowId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1",
      workflowStatus: "paused",
      authVersion: 1,
      layoutRevision: 1,
      activeGrantCount: 0,
      pausedRunCount: 1,
      pausedRunIds: ["cccccccc-1111-4111-8111-ccccccccccc1"],
      message: "流程已暂停，4 条跨空间协作授权已立即收回，1 项在途任务已安全暂停",
    },
  },
  {
    status: 400,
    code: "SAME_SPACE_EDGE_FORBIDDEN",
    message:
      "跨组织连线起点与终点必须属于不同空间或组织，同组织内部步骤请在对应 AI 组织内部工作流中配置",
    invalidEdgeIds: ["e_self_loop_01"],
  },
  {
    status: 403,
    code: "CROSS_SPACE_FLOW_REQUIRED",
    message: "两个空间之间尚未启用跨组织工作流连线，禁止跨空间对话与数据流转",
  },
  {
    status: 410,
    code: "LEGACY_ACTION_RETIRED",
    message: "已升级为可视化流程图「建流即授权」模式，请直接在画布中编辑节点连线并启用或暂停流程",
  },
  {
    flowId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1",
    items: [
      {
        sourceKind: "block",
        seq: 88,
        eventId: "dddddddd-3333-4333-8333-ddddddddddd3",
        action: "cross_space_blocked",
        allowed: false,
        actorName: "系统投递守卫",
        summaryZh: "已拦截暂停后的跨空间消息投递请求，未发出任何数据",
        createdAt: "2026-12-18T06:15:02.000Z",
        detail: { entryPoint: "agent_message", reasonCode: "CROSS_SPACE_AUTH_REVOKED" },
      },
      {
        sourceKind: "audit",
        seq: 1042,
        eventId: "dddddddd-3333-4333-8333-ddddddddddd2",
        action: "flow_paused",
        allowed: true,
        actorName: "夏总",
        summaryZh:
          "暂停了「产品需求到联合交付跨组织流」，收回 4 条跨空间连线授权并安全暂停 1 项在途任务",
        createdAt: "2026-12-18T06:15:00.000Z",
        detail: {
          revokedEdgeCount: 4,
          pausedRunCount: 1,
          authVersion: 1,
          graphDigest: "00ae4bc1da4bf073c564fc0eea8b9eb5c6047827ba128255d51c8ec378a2e055",
        },
      },
    ],
    nextCursor: "MjAyNi0xMi0xOFQwNjoxNTowMC4wMDBafGF1ZGl0fDEwNDI",
  },
  {
    canCreate: true,
    isEnterpriseAdmin: false,
    spaces: [
      {
        spaceId: "spc_solution_06",
        spaceKind: "ai_org",
        partyKey: "ai/22222222-2222-4222-8222-222222222206",
        name: "技术方案中心",
        ownerId: "user_bob",
        ownerName: "陈默",
        ownedByMe: true,
        assignees: [{ kind: "bot", id: "bot_solution_lead", name: "方案主 Bot", isLeader: true }],
      },
    ],
    flows: [
      {
        id: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2",
        name: "售前方案到技术评审流",
        description: "售前提交脱敏客户背景，技术方案团队完成可行性评估",
        status: "pending_peer",
        authVersion: 1,
        layoutRevision: 1,
        graphDigest: "6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941",
        involvedSpaceIds: ["spc_sales_05", "spc_solution_06"],
        consents: [
          {
            spaceId: "spc_sales_05",
            decision: "approved",
            signerName: "林清",
            signerAuthority: "space_owner",
            signedAt: "2026-12-18T06:00:00.000Z",
          },
        ],
        pendingSpaces: [
          { spaceId: "spc_solution_06", spaceName: "技术方案中心", ownerName: "陈默" },
        ],
        myPendingSpaces: ["spc_solution_06"],
        activeGrantCount: 0,
        permissions: {
          canEdit: true,
          canEnable: false,
          canConfirmPeer: true,
          canRejectPeer: true,
          canPause: false,
          canStart: false,
          canViewAudit: true,
        },
        graph: {
          nodes: [
            {
              nodeId: "n_sales",
              title: "售前需求提报",
              spaceId: "spc_sales_05",
              spaceKind: "ai_org",
              spaceName: "售前方案中心",
              partyKey: "ai/22222222-2222-4222-8222-222222222205",
              assigneeBotId: "bot_sales_lead",
              assigneeUserId: null,
              assigneeLabel: "售前主 Bot",
              duty: "整理客户背景与报价范围",
              joinMode: "all",
              initiatorPolicy: { mode: "designated_principals", principalIds: ["user_alice"] },
              x: 80,
              y: 160,
            },
            {
              nodeId: "n_solution",
              title: "技术方案评审",
              spaceId: "spc_solution_06",
              spaceKind: "ai_org",
              spaceName: "技术方案中心",
              partyKey: "ai/22222222-2222-4222-8222-222222222206",
              assigneeBotId: "bot_solution_lead",
              assigneeUserId: null,
              assigneeLabel: "方案主 Bot",
              duty: "输出可行性评估与工期报价",
              joinMode: "all",
              initiatorPolicy: null,
              x: 400,
              y: 160,
            },
          ],
          edges: [
            {
              edgeId: "e_sales_solution",
              fromNodeId: "n_sales",
              toNodeId: "n_solution",
              contract: "提交脱敏后的客户需求与交付目标",
              allowedFields: ["objective", "title"],
              requireReview: true,
              conditionLabel: "",
              grantActive: false,
            },
          ],
        },
        activeRuns: [],
        updatedAt: "2026-12-18T06:00:00.000Z",
      },
    ],
  },
  {
    rejectPeer: {
      request: {
        action: "reject_peer",
        flowId: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2",
        authVersion: 1,
        graphDigest: "6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941",
        spaceIds: ["spc_solution_06"],
        reason: "请收窄为仅传递任务标题与脱敏摘要",
      },
      response: {
        status: 200,
        flowId: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2",
        workflowStatus: "draft",
        authVersion: 1,
        layoutRevision: 1,
        activeGrantCount: 0,
        message: "已退回草稿，本版确认已作废且未生效任何跨空间授权",
      },
    },
    disconnectLastEdge: {
      request: {
        action: "disconnect_and_pause",
        flowId: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2",
        edgeId: "e_sales_solution",
        authVersion: 1,
        layoutRevision: 1,
      },
      response: {
        status: 200,
        flowId: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2",
        workflowStatus: "paused",
        authVersion: 2,
        layoutRevision: 1,
        activeGrantCount: 0,
        removedEdgeIds: ["e_sales_solution"],
        pausedRunCount: 1,
        pausedRunIds: ["cccccccc-2222-4222-8222-ccccccccccc2"],
        message: "已断开最后一条跨组织连线并自动停用流程，授权已立即收回，1 项在途任务已安全暂停",
      },
    },
  },
  {
    canCreate: false,
    isEnterpriseAdmin: false,
    spaces: [
      {
        spaceId: "spc_legal_03",
        spaceKind: "ai_org",
        partyKey: "ai/11111111-1111-4111-8111-111111111103",
        name: "法务合规中心",
        ownerId: "user_admin",
        ownerName: "夏总",
        ownedByMe: false,
        assignees: [{ kind: "bot", id: "bot_legal_lead", name: "合规主 Bot", isLeader: true }],
      },
    ],
    flows: [
      {
        id: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1",
        name: "产品需求到联合交付跨组织流",
        description: "产品规划拆分后并行进入研发与法务，双路汇聚完成最终验收",
        status: "active",
        authVersion: 1,
        layoutRevision: 1,
        graphDigest: "00ae4bc1da4bf073c564fc0eea8b9eb5c6047827ba128255d51c8ec378a2e055",
        viewScope: "participant_subgraph",
        consents: [],
        pendingSpaces: [],
        myPendingSpaces: [],
        activeGrantCount: 2,
        permissions: {
          canEdit: false,
          canEnable: false,
          canConfirmPeer: false,
          canRejectPeer: false,
          canPause: false,
          canStart: false,
          canViewAudit: false,
        },
        readonlySubgraph: {
          nodes: [
            {
              nodeId: "n_intake",
              title: "上游交接节点",
              spaceLabel: "上游发起空间（脱敏）",
              assigneeLabel: "授权发起方",
              duty: "按连线白名单提交合规审查摘要",
              isAuthorizedMemberNode: false,
              x: 64,
              y: 176,
            },
            {
              nodeId: "n_legal",
              title: "法务合规审查",
              spaceId: "spc_legal_03",
              spaceLabel: "法务合规中心",
              assigneeLabel: "合规主 Bot",
              duty: "核查隐私条款与对外交付合规性",
              isAuthorizedMemberNode: true,
              x: 368,
              y: 176,
            },
            {
              nodeId: "n_accept",
              title: "下游验收节点",
              spaceLabel: "下游接收空间（脱敏）",
              assigneeLabel: "授权验收方",
              duty: "接收合规放行意见",
              isAuthorizedMemberNode: false,
              x: 672,
              y: 176,
            },
          ],
          edges: [
            {
              edgeId: "e_intake_legal",
              fromNodeId: "n_intake",
              toNodeId: "n_legal",
              contract: "提交涉外与隐私合规审查摘要",
              allowedFields: ["summary", "title"],
              requireReview: false,
              grantActive: true,
            },
            {
              edgeId: "e_legal_accept",
              fromNodeId: "n_legal",
              toNodeId: "n_accept",
              contract: "提交合规放行意见",
              allowedFields: ["summary", "title"],
              requireReview: false,
              grantActive: true,
            },
          ],
        },
        activeRuns: [
          {
            id: "cccccccc-1111-4111-8111-ccccccccccc1",
            title: "炬灵 3.0 官网改版联合交付",
            state: "running",
            pauseReason: null,
            workflowAuthVersion: 1,
            activeNodeIds: ["n_legal"],
            completedNodeIds: [],
            startedByName: "授权发起人",
            startedAt: "2026-12-18T06:00:00.000Z",
            revision: 2,
            artifactVersion: null,
            canRevokeArtifact: false,
            deliveries: [
              {
                deliveryId: "eeeeeeee-1111-4111-8111-eeeeeeeeeee2",
                edgeId: "e_intake_legal",
                fromNodeId: "n_intake",
                toNodeId: "n_legal",
                targetSpaceId: "spc_legal_03",
                deliveryState: "delivered",
                approvalState: "not_required",
                deliveredPayload: {
                  title: "炬灵 3.0 官网改版联合交付",
                  summary: "涉及官网隐私政策与用户协议更新摘要",
                },
              },
            ],
            availableActions: [
              {
                kind: "advance",
                edgeId: "e_legal_accept",
                fromNodeId: "n_legal",
                toNodeId: "n_accept",
                toNodeTitle: "下游验收节点",
                requiresReview: false,
              },
            ],
          },
        ],
        updatedAt: "2026-12-18T05:50:00.000Z",
      },
    ],
  },
] as const;

import "../stage-a/intent/review.test-support.js";
import { createHash } from "node:crypto";
import type { ArtifactStore } from "@rakazo/adapter-kit";
import {
  crossAuditPage,
  crossError,
  crossReceipt,
  crossWorkflowView,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PrismaClient, startPrivateWorkflow } from "@rakazo/db";
import { createDb, WorkflowFailure } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { download } from "./cross-org-handlers.js";
import { mountOrganizationWorkflows, workflowCommand } from "./index.js";

const origin = "https://example.invalid";
const endpoint = "/api/v1/torchling/organization-workflows";
const flowId = "135827bd-d259-45b9-a8db-cca10fd2d535";
const start = { action: "start", startNodeId: "n_intake", flowId, payload: { title: "交接验证" } };
const grant = { action: "grant", flowId, edge: 0, side: "both", revision: 2 };
const headers = { "content-type": "application/json", origin };
// Run against the loopback test_cwf fixture after cross-workflow.test.ts has
// installed the production restrictive policies and single-owner memberships.
const rlsPort = Number(process.env.CWF_RLS_TEST_PORT);
describe.runIf(Number.isInteger(rlsPort) && rlsPort >= 58000 && rlsPort <= 65535)(
  "organization workflows over FORCE RLS",
  () => {
    const connect = (role: "rakazo_app" | "cwf_fixture") =>
      createDb(`postgresql://${role}@127.0.0.1:${rlsPort}/test_cwf`, { encryptContent: false });
    let db: ReturnType<typeof connect>;
    let seed: ReturnType<typeof connect>;
    beforeAll(() => {
      db = connect("rakazo_app");
      seed = connect("cwf_fixture");
    });
    function route(userId: string) {
      const app = new Hono();
      mountOrganizationWorkflows(
        app,
        db.prisma,
        origin,
        async () => ({
          sessionId: "test",
          actor: {
            userId,
            spaceId: userId === "boss" ? "sd" : userId === "bb" ? "s-peer" : "sa",
            email: "test@example.invalid",
            isDeploymentOwner: false,
          },
        }),
        undefined,
        async () => {},
      );
      return {
        get: async () => {
          const r = await app.request(endpoint);
          expect(r.status).toBe(200);
          return crossWorkflowView.parse(await r.json());
        },
        post: (body: object) =>
          app.request(endpoint, { method: "POST", headers, body: JSON.stringify(body) }),
      };
    }
    beforeEach(async () => {
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "cwfo");
      const policies = await seed.prisma.$queryRaw<
        unknown[]
      >`SELECT p.polname FROM pg_policy p JOIN pg_class c ON p.polrelid=c.oid
        WHERE p.polname IN ('personal_home','own_organization') AND NOT p.polpermissive AND c.relrowsecurity AND c.relforcerowsecurity`;
      expect(policies).toHaveLength(2);
    });
    afterEach(() => vi.unstubAllEnvs());
    afterAll(async () => {
      for (const client of [seed, db]) {
        await client.prisma.$disconnect();
        await client.pool.end();
      }
    });
    function design(uid: string) {
      const source = uid === "boss" ? "sd" : "sa";
      return {
        ...samples[1].request,
        action: "create",
        publishImmediately: false,
        graph: {
          ...samples[1].request.graph,
          nodes: samples[1].request.graph.nodes.map((n, i) => {
            const spaceId = i ? "s-peer" : source;
            return {
              ...n,
              spaceId,
              spaceKind: spaceId === "sa" ? "ai_org" : "space",
              partyKey:
                spaceId === "sa" ? "ai/aa000000-0000-4000-8000-00000000000a" : `space/${spaceId}`,
              assigneeBotId: spaceId === "sa" ? "bot-a" : null,
            };
          }),
        },
      };
    }
    it.each([
      { uid: "boss", allowed: ["s-admin-ai", "s-peer", "s-team", "sd"] },
      { uid: "aa", allowed: ["s-peer", "sa"] },
    ])(
      "GET and POST isolate the $uid directory and persisted bindings",
      async ({ uid, allowed }) => {
        const api = route(uid);
        const view = await api.get();
        expect(view.spaces.map((s) => s.spaceId).sort()).toEqual(allowed);
        expect(JSON.stringify(view)).not.toMatch(
          /hidden-|私人空间|进化组织|四席终验组|未审批项目|s-other-home|s-resource|s-evolution|s-custom/,
        );
        for (const spaceId of [
          "s-home",
          "s-other-home",
          "s-resource",
          "s-evolution",
          "s-custom",
          "s-pending",
          ...(uid === "aa" ? ["s-team", "sb"] : ["sa"]),
        ]) {
          const create = design(uid);
          const saved = await api.post(create);
          expect(saved.status).toBe(200);
          const { flowId } = crossReceipt.parse(await saved.json());
          Object.assign(create.graph.nodes[1]!, { spaceId, partyKey: `space/${spaceId}` });
          const update = { ...create, action: "update", flowId, authVersion: 1, layoutRevision: 1 };
          const denied = async (response: Response) => {
            expect(response.status).toBe(403);
            expect(crossError.parse(await response.json()).code).toBe("FORBIDDEN_WORKFLOW_SPACE");
          };
          await denied(await api.post(create));
          await denied(await api.post(update));
          await seed.prisma.$executeRaw`UPDATE torchling_governance.a_cross_org_workflows
          SET canonical_graph_json=jsonb_set(canonical_graph_json,'{nodes,1,spaceId}',to_jsonb(${spaceId}::text)),
              involved_space_ids=array_replace(involved_space_ids,'s-peer',${spaceId}) WHERE id=${flowId}::uuid AND org='cwfo'`;
          await denied(await api.post({ action: "enable", flowId, authVersion: 1 }));
        }
      },
      60000,
    );
    it.each(["confirm_peer", "reject_peer"])(
      "GET masks the remote AI and POST accepts only the local project for %s",
      async (action) => {
        const result = await route("aa").post({ ...design("aa"), publishImmediately: true });
        expect(result.status).toBe(200);
        const pending = crossReceipt.parse(await result.json());
        expect(pending.workflowStatus).toBe("pending_peer");
        const peer = route("bb");
        const view = await peer.get();
        expect(view.spaces.map((p) => p.spaceId).sort()).toEqual(["s-peer", "sb"]);
        const item = view.flows.find((w) => w.id === pending.flowId)!;
        expect(item).toMatchObject({
          viewScope: "participant_subgraph",
          status: "pending_peer",
          permissions: {
            canConfirmPeer: true,
            canRejectPeer: true,
            canEdit: false,
            canEnable: false,
            canViewAudit: false,
          },
          consents: [],
          activeRuns: [],
          myPendingSpaces: ["s-peer"],
        });
        expect(JSON.stringify(item)).not.toMatch(
          /"sa"|bot-a|ai\/aa000|user_alice|售前需求提报|私人空间|hidden-/,
        );
        const cmd = {
          action,
          flowId: item.id,
          authVersion: item.authVersion,
          graphDigest: item.graphDigest,
          spaceIds: item.myPendingSpaces,
          ...(action === "reject_peer" ? { reason: "test" } : {}),
        };
        expect((await peer.post({ ...cmd, spaceIds: ["sa", "s-peer"] })).status).toBe(403);
        expect((await route("boss").post(cmd)).status).toBe(403);
        const accepted = await peer.post(cmd);
        expect(accepted.status).toBe(200);
        expect(crossReceipt.parse(await accepted.json()).workflowStatus).toBe(
          action === "confirm_peer" ? "active" : "draft",
        );
      },
    );
  },
);
function fixture(
  result: { status: number },
  active = true,
  checkEntry?: typeof startPrivateWorkflow.intent.checkEntry,
  tx?: object,
) {
  const query = vi.fn(async () => [{ result }]);
  const app = new Hono();
  mountOrganizationWorkflows(
    app,
    {
      $queryRaw: query,
      $transaction: (work: (tx: unknown) => Promise<unknown>) => work(tx),
    } as unknown as PrismaClient,
    origin,
    async () =>
      active
        ? {
            actor: {
              userId: "employee",
              spaceId: "home",
              email: "case@example.invalid",
              isDeploymentOwner: false,
            },
            sessionId: "signed-session",
          }
        : null,
    undefined,
    checkEntry,
  );
  const post = (data: object, source = origin) =>
    app.request(endpoint, {
      method: "POST",
      headers: { ...headers, origin: source },
      body: JSON.stringify(data),
    });
  return { query, post, app };
}
describe("two-tier workflow API", () => {
  beforeEach(() => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "enterprise");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it("binds team and space together and rejects ambiguous reads", async () => {
    const { app, query } = fixture({ status: 200 });
    expect((await app.request(`${endpoint}?teamId=${flowId}`)).status).toBe(400);
    expect((await app.request(`${endpoint}?teamId=${flowId}&spaceId=org`)).status).toBe(200);
    expect(query).toHaveBeenCalledWith(
      expect.anything(),
      "enterprise",
      "signed-session",
      flowId,
      "org",
    );
  });
  it("fails closed before executing a foreign or anonymous write", async () => {
    const { post, query } = fixture({ status: 200 });
    expect((await post(grant, "https://elsewhere.invalid")).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
    expect((await fixture({ status: 200 }, false).post(grant)).status).toBe(401);
  });
  describe.each([true, false])("workflow space boundaries (admin=%s)", (admin) => {
    const [own, joined, foreign, team] = samples[0].spaces;
    const forbidden = [
      "personal-workspace",
      "public-bot-resource",
      foreign.spaceId,
      "other-custom-org",
    ];
    if (!admin) forbidden.push(team.spaceId);
    function directory(legacySpace?: string) {
      const loaded: string[] = [];
      const writes: string[] = [];
      const spaces = [
        { ...own, ownedByMe: true, member: false },
        { ...joined, ownedByMe: false, member: true },
        { ...foreign, ownedByMe: false, member: false, name: "我的 AI 进化组织" },
        {
          ...foreign,
          ownedByMe: false,
          member: false,
          spaceId: "other-custom-org",
          name: "四席终验组",
        },
        { ...team, spaceKind: "space", ownedByMe: false, member: false },
      ];
      const graph = {
        ...samples[1].request.graph,
        nodes: samples[1].request.graph.nodes.map((n, i) => ({
          ...n,
          spaceId: i ? (legacySpace ?? joined.spaceId) : own.spaceId,
          assigneeBotId: null,
        })),
      };
      const tx = {
        async $queryRawUnsafe(sql: string, ...args: unknown[]) {
          if (sql.includes("SELECT m.role IN")) return [{ admin }];
          if (sql.includes("SELECT sp.id AS")) {
            expect(args).toEqual(["enterprise", "employee", admin]);
            expect(sql).toContain("torchling_governance.personal_workspaces");
            expect(sql).toContain("torchling_governance.public_bot_resource_spaces");
            expect(sql).toContain("torchling_governance.company_workspaces");
            expect(sql).toContain("torchling_governance.workspace_requests");
            return spaces;
          }
          if (sql.includes("SELECT 'bot' AS kind")) {
            loaded.push(String(args[0]));
            return [{ kind: "bot", id: `bot-${args[0]}`, name: "Bot", isLeader: true }];
          }
          if (sql.includes("SELECT w.*,l.layout_json") && args[1])
            return [
              {
                id: flowId,
                status: "draft",
                auth_version: 1,
                layout_revision: 1,
                layout_json: {},
                canonical_graph_json: {
                  ...graph,
                  nodes: graph.nodes.map(({ x: _x, y: _y, ...n }) => n),
                },
                involved_space_ids: graph.nodes.map((n) => n.spaceId),
              },
            ];
          if (sql.includes("SELECT id FROM a_cross_org_workflows")) return [{ id: flowId }];
          return [];
        },
        async $executeRawUnsafe(sql: string) {
          if (!sql.startsWith("SET LOCAL") && !sql.includes("a_cross_space_block_events"))
            writes.push(sql);
          return 1;
        },
      };
      return { ...fixture({ status: 200 }, true, undefined, tx), loaded, writes, graph };
    }
    it("GET omits hidden spaces and never loads their assignees", async () => {
      const { app, loaded } = directory();
      const res = await app.request(endpoint);
      expect(res.status).toBe(200);
      const view = crossWorkflowView.parse(await res.json());
      const expected = [own.spaceId, joined.spaceId, ...(admin ? [team.spaceId] : [])];
      expect(view.spaces.map((s) => s.spaceId)).toEqual(expected);
      expect(loaded).toEqual(expected);
      expect(JSON.stringify(view)).not.toMatch(
        /我的 AI 进化组织|四席终验组|personal-workspace|public-bot-resource/,
      );
    });
    it.each(forbidden)("POST rejects forged and persisted bindings to %s", async (spaceId) => {
      const { post, writes, loaded } = directory();
      const old = directory(spaceId);
      const create = { ...samples[1].request, graph: old.graph };
      const update = { ...create, action: "update", flowId, authVersion: 1, layoutRevision: 1 };
      for (const res of [
        await post(create),
        await post(update),
        await old.post({ action: "enable", flowId, authVersion: 1 }),
      ]) {
        expect(res.status).toBe(403);
        expect(crossError.parse(await res.json())).toEqual({
          status: 403,
          code: "FORBIDDEN_WORKFLOW_SPACE",
          message: "所选空间不可用于跨组织工作流编排或无访问权限",
        });
      }
      expect([...writes, ...old.writes]).toEqual([]);
      expect([...loaded, ...old.loaded]).not.toContain(spaceId);
    });
  });
  it.each([
    { action: "openArtifact", runId: flowId, flowId, position: 0 },
    { action: "revokeArtifact", runId: flowId, flowId, actor: "forged" },
    { ...start, artifactVersion: -1 },
    { ...grant, actor: "owner" },
    { ...grant, edge: -1 },
    { ...start, payload: { title: "x", privateText: "no" } },
    { action: "manage", teamId: flowId },
    { ...grant, side: "other" },
  ])("rejects malformed and forged commands", (body) => {
    expect(workflowCommand.safeParse(body).success).toBe(false);
  });
  it.each(["grant", "revoke", "initiators"])(
    "retires %s after login and before parsing old parameters",
    async (action) => {
      const { query, post } = fixture({ status: 200 });
      const res = await post({ action, actor: "bad" });
      expect(res.status).toBe(410);
      expect(await res.json()).toEqual(samples[6]);
      expect(query).not.toHaveBeenCalled();
      expect((await fixture({ status: 200 }, false).post({ action })).status).toBe(401);
      expect((await post({ action }, "https://elsewhere.invalid")).status).toBe(403);
    },
  );
  it.each(["FORBIDDEN", "CONFLICT"] as const)(
    "maps intent %s without creating a workflow",
    async (kind) => {
      const { post, query } = fixture({ status: 200 }, true, async () => {
        throw new ClientError(kind, "意图检查");
      });
      expect((await post(samples[1].request)).status).toBe(kind === "FORBIDDEN" ? 403 : 409);
      expect(query).not.toHaveBeenCalled();
    },
  );
  it.each([0, 1, 2])(
    "requires both space approvals and detects stale updates (%i owned)",
    async (owned) => {
      const nodes = samples[1].request.graph.nodes;
      const receipts: object[] = [];
      const grants: unknown[][] = [];
      const workflow: Record<string, unknown> = {
        auth_version: 1,
        layout_revision: 1,
        status: "draft",
      };
      // Exercise the actual design, consent and version checks with an in-memory transaction.
      const tx = {
        async $queryRawUnsafe(sql: string, ...args: unknown[]) {
          if (sql.includes("set_config('app.org_id'"))
            expect(args).toEqual(["enterprise", "employee", "home"]);
          if (sql.includes("SELECT m.role IN")) return [{ admin: false }];
          if (sql.includes("SELECT sp.id AS"))
            return nodes.map((node, n) => ({
              spaceId: node.spaceId,
              spaceKind: node.spaceKind,
              partyKey: node.partyKey,
              ownedByMe: n < owned,
              member: true,
            }));
          if (sql.includes("SELECT 'bot' AS kind"))
            return nodes
              .filter((n) => n.spaceId === args[0])
              .map((n) => ({ kind: "bot", id: n.assigneeBotId }));
          if (sql.includes("SELECT w.*,l.layout_json")) return [workflow];
          if (sql.includes("SELECT id FROM a_cross_org_workflows")) return [{ id: workflow.id }];
          if (sql.includes("FROM a_cross_org_space_consents c")) return [...receipts];
          return [];
        },
        async $executeRawUnsafe(sql: string, ...args: unknown[]) {
          if (sql.includes("INSERT INTO a_cross_org_workflows("))
            Object.assign(workflow, {
              id: args[1],
              canonical_graph_json: JSON.parse(String(args[5])),
              graph_digest: args[6],
              involved_space_ids: args[7],
            });
          if (sql.includes("INSERT INTO a_cross_org_workflow_layouts"))
            workflow.layout_json = JSON.parse(String(args[2]));
          if (sql.includes("INSERT INTO a_cross_org_space_consents"))
            receipts.push({ space_id: args[2], decision: args[3], valid: true });
          if (sql.includes("INSERT INTO a_cross_space_edge_grants")) grants.push(args);
          return 1;
        },
      };
      const { post } = fixture({ status: 200 }, true, undefined, tx);
      const created = await post(samples[1].request);
      expect(receipts).toHaveLength(owned);
      expect(grants).toHaveLength(owned === 2 ? 1 : 0);
      if (!owned) {
        expect(created.status).toBe(403);
        expect(workflow.id).toBeUndefined();
        return;
      }
      expect(created.status).toBe(200);
      expect(await created.json()).toMatchObject({
        workflowStatus: owned === 2 ? "active" : "pending_peer",
        activeGrantCount: grants.length,
      });
      if (owned === 2) expect(grants[0]?.slice(5, 7)).toEqual(nodes.map((n) => n.spaceId));
      const stale = await post({
        ...samples[1].request,
        action: "update",
        flowId: workflow.id,
        authVersion: 1,
        layoutRevision: 2,
      });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({
        code: "STALE_REVISION",
        message: "流程已变化，请刷新后重试",
      });
    },
  );
  it("keeps the policy failure code and reason", async () => {
    const { post } = fixture({ status: 200 }, true, async () => {
      throw new ClientError("CONFLICT", "规范审查未通过", "REVIEW_UNAVAILABLE");
    });
    const res = await post(samples[1].request);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      status: 409,
      code: "REVIEW_UNAVAILABLE",
      message: "规范审查未通过",
    });
  });
  it("rejects old download IDs and disallows missing credentials on audit", async () => {
    const { app } = fixture({ status: 200 });
    expect((await app.request(`${endpoint}?artifactVersion=1&position=0`)).status).toBe(400);
    expect(
      (await fixture({ status: 200 }, false).app.request(`${endpoint}/${flowId}/audit`)).status,
    ).toBe(401);
  });
  it.each(["revoked", "corrupt", "valid"])(
    "downloads only after byte verification and second authorization (%s)",
    async (mode) => {
      const app = new Hono();
      const body = new Uint8Array([1, 2, 3]);
      const hash = createHash("sha256").update(body).digest("hex");
      const file = {
        id: "artifact",
        storageKey: "storage",
        spaceId: "s",
        owner: "u",
        name: "file",
        hash,
        botId: null,
        version: 1,
      };
      const verify = vi.fn(async (...args: unknown[]) => {
        if (args[3] && mode === "revoked")
          throw new WorkflowFailure(403, "CROSS_SPACE_AUTH_REVOKED", "已撤回");
        return file;
      });
      const get = vi.fn(async () => (mode === "corrupt" ? new Uint8Array([0]) : body));
      app.get("/", async (c) => {
        try {
          return await download(
            c,
            {} as PrismaClient,
            { org: "o", spaceId: "s", userId: "u" },
            { flowId, runId: flowId, nodeId: "n_a", edgeId: "e_a", artifactVersion: 1 },
            { get } as unknown as ArtifactStore,
            verify,
          );
        } catch (e) {
          if (e instanceof WorkflowFailure) return c.body(null, e.status);
          throw e;
        }
      });
      const res = await app.request("/");
      expect(verify).toHaveBeenCalledTimes(2);
      expect(res.status).toBe(mode === "valid" ? 200 : 403);
      expect((await res.arrayBuffer()).byteLength).toBe(mode === "valid" ? 3 : 0);
    },
  );
});

it.each([0, 8, 10] as const)("reads the frozen directory at offset %i", (i) => {
  expect(crossWorkflowView.parse(samples[i])).toEqual(samples[i]);
});
it.each([samples[1], samples[2], samples[3], samples[9].rejectPeer, samples[9].disconnectLastEdge])(
  "round trips $request.action without legacy fields",
  ({ request, response }) => {
    expect(workflowCommand.parse(request)).toEqual(request);
    expect(crossReceipt.parse(response)).toEqual(response);
  },
);
it.each([4, 5, 6] as const)("keeps the published error at offset %i", (i) =>
  expect(crossError.parse(samples[i])).toEqual(samples[i]),
);
it("keeps sample 8 descending and binds its cursor to the last audit row", () => {
  const page = crossAuditPage.parse(samples[7]);
  expect(page.items.map((i) => i.sourceKind)).toEqual(["block", "audit"]);
  const [head, tail] = page.items;
  expect(Date.parse(head!.createdAt)).toBeGreaterThan(Date.parse(tail!.createdAt));
  expect(Buffer.from(page.nextCursor!, "base64url").toString()).toBe(
    [tail!.createdAt, tail!.sourceKind, tail!.seq].join("|"),
  );
});
