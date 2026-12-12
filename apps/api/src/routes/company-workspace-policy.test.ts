import { describe,it,expect,vi } from "vitest";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { checkCompanyRpc } from "./company-workspace-policy.js";
vi.mock("@rakazo/db",()=>({
  companyWorkspaceOrg:()=>"org",
  companySpaces:async()=>[{id:"team",kind:"ai-organization",manager:false},{id:"other",kind:"private",manager:true},
    {id:"shared",kind:"shared",manager:false},{id:"project",kind:"project",manager:false}]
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
