import { describe, expect, it } from "vitest";
import type { WorkflowDraft } from "@rakazo/contracts";
import { validatedDraft, bindDraftTasks, workflowRunCommand, workflowDesignCommand, workflowStepEdit } from "./workflow-designer.js";

const role={id:"ROLE-002",name:"项目经理 / 项目协调员",output:"项目计划",criteria:"逐项核对"};
const bot={id:"b",name:"负责人",roles:[role]};
function sample(assignmentRoleId?:string, name=""):WorkflowDraft {
  return {schemaVersion:1,name:"交接",category:"",edges:[],nodes:[{
    kind:"BOT_TASK",name:"复核",x:0,y:0,id:"11111111-bbbb-4bbb-8ccc-111111111111",
    botId:bot.id,role:name,assignmentRoleId,input:"复核上游结果",output:"",criteria:"",
  }]};
}
describe("workflow authoring",()=>{
  it("retries only invalid draft formats and caps attempts",async()=>{
    const repairs:string[]=[];
    const valid=sample();
    expect(await validatedDraft(async hint=>{
      repairs.push(hint);
      return hint ? JSON.stringify(valid) : '{"nodes":[]}';
    })).toEqual(valid);
    expect(repairs[1]).toContain("schemaVersion");
    let attempts=0;
    expect(await validatedDraft(async()=>{attempts++;return "{"})).toBeUndefined();
    expect(attempts).toBe(2);
    await expect(validatedDraft(async()=>{throw Error("cancelled")})).rejects.toThrow("cancelled");
  });
  it("keeps running published workflows separate from design and discussion",()=>{
    expect(workflowRunCommand("请现在运行现成的私人工作流「样例」已发布的修订4，不要新建")).toBe(true);
    expect(workflowRunCommand("请创建一个工作流，先复核，后交付。暂不运行")).toBe(false);
    expect(workflowRunCommand("会上提到“启动工作流”，仅讨论交接")).toBe(false);
    expect(workflowRunCommand("如何运行已发布的工作流？")).toBe(false);
  });
  it("distinguishes creation, revision and discussion",()=>{
    expect(workflowDesignCommand("请创建一个工作流，先核对再汇总")).toBe("create");
    expect(workflowDesignCommand("帮我把刚才生成的工作流里，备品改为3件")).toBe("edit");
    expect(workflowDesignCommand("调整一下上一轮的工作流")).toBe("edit");
    expect(workflowDesignCommand("请解释如何创建工作流")).toBeNull();
    expect(workflowDesignCommand("生成工作流程图")).toBeNull();
    expect(workflowDesignCommand("把这个工作流给我看看，不要修改")).toBeNull();
  });
  it("separates adjacent edits from new drafts and questions",()=>{
    expect(workflowDesignCommand("再帮我新建一个工作流，调整第二步")).toBe("create");
    expect(workflowStepEdit("再把第二步的4件改成5件，其他内容不变，保存。")).toBe(true);
    expect(workflowStepEdit("第三个节点怎么改成审批？")).toBe(false);
    expect(workflowStepEdit("把第二步改成5件但不要保存")).toBe(false);
    expect(workflowStepEdit("请创建工作流，第二步改成5件")).toBe(false);
  });
  it("uses the selected Bot's sole valid appointment and preserves manual output",()=>{
    const d=sample();
    d.nodes[0]!.output="本次复核表";
    bindDraftTasks(d,[bot]);
    expect(d.nodes[0]).toMatchObject({assignmentRoleId:role.id,role:role.name,output:"本次复核表",criteria:role.criteria});
  });
  it("resolves unique short names but never guesses across roles or Bots",()=>{
    const multi={...bot,roles:[role,{...role,id:"other",name:"产品经理"}]};
    const named=sample(undefined,"项目经理");
    bindDraftTasks(named,[multi]);
    expect(named.nodes[0]?.assignmentRoleId).toBe(role.id);
    for (const [draft,options] of [[sample(),[multi]],[sample("not-held"),[bot]],[sample(role.id),[{...bot,id:"different"}]]] as const){
      bindDraftTasks(draft,[...options]);
      expect(draft.nodes[0]?.assignmentRoleId).toBeUndefined();
    }
  });
  it("keeps a prior assignment on edits, but not after revocation",()=>{
    const draft=sample();
    const prior=sample(role.id);
    const another={...role,id:"other",name:"产品经理"};
    bindDraftTasks(draft,[{...bot,roles:[another,role]}],prior);
    expect(draft.nodes[0]?.assignmentRoleId).toBe(role.id);
    const revoked=sample();
    bindDraftTasks(revoked,[{...bot,roles:[another]}],prior);
    expect(revoked.nodes[0]?.assignmentRoleId).toBeUndefined();
  });
});
