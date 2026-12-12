import { describe,it,expect,vi } from "vitest";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { checkCompanyRpc } from "./company-workspace-policy.js";
vi.mock("@rakazo/db",()=>({
  pendingAskIn: (msg: {blocks: string}) => ({ask: msg.blocks}),
  isTextAnswerableAsk: (kind: string) => kind === "question",
  companyWorkspaceOrg:()=>"org",
  companySpaces:async()=>[{id:"team",kind:"ai-organization",manager:false},{id:"other",kind:"private",manager:true},
    {id:"managed",kind:"shared",manager:true},{id:"shared",kind:"shared",manager:false},{id:"project",kind:"project",manager:false}]
}));
const actor={userId:"member",spaceId:"team"} as Actor;
function run(path:string,owner=true,input:unknown={}){
  return checkCompanyRpc({$queryRaw:async()=>owner?[{id:"team"}]:[]} as unknown as PrismaClient,actor,path.split("."),input);
}
describe("AI organization catalog access",()=>{
  it("requires an active owner for every directory read",async()=>{
    for(const op of ["bots.templates","marketplace.catalog"]){
      await expect(run(op)).resolves.toBeUndefined();
      await expect(run(op,false)).rejects.toMatchObject({code:"FORBIDDEN"});
      await expect(run(op,true,{spaceId:"other"})).rejects.toMatchObject({code:"FORBIDDEN"});
    }
  });
  it("rejects a shared working context and permits listings for an authorized project member",async()=>{
    for (const spaceId of ["shared","project","invisible"]) {
      const check=(op:string)=>checkCompanyRpc({} as PrismaClient,{...actor,spaceId},op.split("."),{});
      for (const op of ["marketplace.catalog","bots.templates"]) {
        if(spaceId!=="project") await expect(check(op)).rejects.toMatchObject({code:"FORBIDDEN"});
        else await expect(check(op)).resolves.toBeUndefined();
      }
      for (const op of ["bots.createFromTemplate","capabilities.list","mcp.servers.list","capabilities.install"])
        await expect(check(op)).rejects.toMatchObject({code:"FORBIDDEN"});
    }
  });
  it("keeps installed resources, writes and provider probes restricted",async()=>{
    await expect(run("capabilities.catalogSearch",true,{query:""})).rejects.toMatchObject({code:"FORBIDDEN"});
    for(const input of [{query:"project"},{query:"",usePublicCatalog:true}])
      await expect(run("capabilities.catalogSearch",true,input)).rejects.toMatchObject({code:"FORBIDDEN"});
    for(const op of ["capabilities.sourcePresets","capabilities.list","mcp.servers.list","mcp.assignments.list","bots.createFromTemplate","capabilities.install","capabilities.remove","mcp.servers.create","mcp.assignments.set","marketplace.review","vault.list"])
      await expect(run(op)).rejects.toMatchObject({code:"FORBIDDEN"});
  });
});

describe("AI organization member actions", () => {
  it("allows only a pure appearance patch by the active owner", async () => {
    const input = {botId:"mine", color:"purple", avatarSet:"organic"};
    await expect(run("bots.update",true,input)).resolves.toBeUndefined();
    await expect(run("botAvatars.generation")).resolves.toBeUndefined();
    for(const patch of [{name:"changed"},{modelId:"x"},{modelCredentialId:"x"},{fleetManagement:true},{instructions:"x"},{voiceId:"x"}])
      await expect(run("bots.update",true,{...input,...patch})).rejects.toMatchObject({code:"FORBIDDEN"});
    for(const op of ["bots.update","botAvatars.generation","threads.retry","threads.answerToolQuestion"])
      await expect(run(op,false,input)).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(run("botAvatars.createDesigner")).rejects.toMatchObject({code:"FORBIDDEN"});
  });
  it("restricts retries and tool questions to direct member chats", async () => {
    for (const op of ["threads.retry","threads.answerToolQuestion"]) {
      await expect(run(op,true,{botId:"mine"})).resolves.toBeUndefined();
      await expect(run(op,true,{groupId:"group"})).rejects.toMatchObject({code:"FORBIDDEN"});
    }
  });
  it("does not admit secret or approval requests through ordinary answers", async () => {
    for (const blocks of ["question","secret","approval",null]) {
      const db = {$queryRaw:async()=>[{id:"team"}],message:{findFirst:async()=>blocks && {blocks}}};
      const attempt=checkCompanyRpc(db as unknown as PrismaClient,actor,["threads","answer"],
        {botId:"mine",messageId:"message",runId:"round"});
      if(blocks==="question") await expect(attempt).resolves.toBeUndefined();
      else await expect(attempt).rejects.toMatchObject({code:"FORBIDDEN"});
    }
  });
});

describe("company model settings", () => {
  const check = (spaceId: string, op: string, input: unknown, admin = true) =>
    checkCompanyRpc(
      { member: { findFirst: async () => admin ? { id: "admin" } : null } } as unknown as PrismaClient,
      { ...actor, spaceId }, op.split("."), input,
    );
  it("rejects separate keys and overrides, including managed public spaces", async () => {
    for (const space of ["other", "team", "managed", "project"]) {
      for (const op of ["models.organizationConnections.create", "models.organizationConnections.select",
        "models.setDefault", "models.setBackups", "spaceSettings.setOverride", "bots.update"]) {
        await expect(check(space, op, { modelCredentialId: "test" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
      for (const op of ["models.connect", "models.beginOAuth", "models.setRole", "models.setMedia"]) {
        for (const input of [{}, { scope: "space" }])
          await expect(check(space, op, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
        if (space !== "other")
          await expect(check(space, op, { scope: "account" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
    }
  });
  it("preserves administrator account settings and read access", async () => {
    for (const op of ["models.connect", "models.beginOAuth", "models.setRole", "models.setMedia",
      "models.finishOAuth", "models.rename", "models.saveModelSettings", "models.disconnect"]) {
      await expect(check("other", op, { scope: "account" })).resolves.toBeUndefined();
      await expect(check("other", op, { scope: "account" }, false)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(check("team", "models.list", {}, false)).resolves.toBeUndefined();
  });
});
