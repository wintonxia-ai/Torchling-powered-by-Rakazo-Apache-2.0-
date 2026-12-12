import {afterEach,describe,expect,it,vi} from "vitest";
import {engineeringGrantIssue} from "./engineering-trial.js";

const cfg={base_url:"http://127.0.0.1:1",organization_id:"org",bot_id:"controller",
  project_id:"p",repository_ref:"repo",branch:"dev",capability_bearer:"test",connector_bearer:"test",
  callback_signing_key:"test",task_kind:"add-boundary-test" as const,user:"owner"};
const grant={id:"g",project:"p",repository:"repo",branch:"dev",harness:"OpenHands",
  state:"active",operations:["read","modify","test","commit"],tools:[]};
const caps={platform:"rakazo",organization_id:"org",bot_id:"controller",mapping:"mapped",grants:[grant]};
const order={objective:"test",deliverable:"test",acceptance:"test"};
afterEach(()=>vi.unstubAllGlobals());
describe("last-mile engineering grant",()=>{
  it("rechecks after queuing and observes revocation",async()=>{
    const request=vi.fn().mockResolvedValueOnce(Response.json(caps))
      .mockResolvedValueOnce(Response.json({...caps,grants:[{...grant,state:"revoked"}]}));
    vi.stubGlobal("fetch",request);
    expect(await engineeringGrantIssue(cfg,order)).toBeUndefined();
    expect(await engineeringGrantIssue(cfg,order)).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("rejects a mismatched identity or split grants",async()=>{
    for(const payload of [{...caps,platform:"other"},{...caps,bot_id:"leader"},{...caps,organization_id:"other"},
      {...caps,mapping:"disabled"},{...caps,grants:[{...grant,operations:["read","test"]},{...grant,id:"other",operations:["modify","commit"]}]},
      ...["project","repository","branch","harness","state"].map(k=>({...caps,grants:[{...grant,[k]:k==="state"?"suspended":"other"}]}))]){
      vi.stubGlobal("fetch",async()=>Response.json(payload));
      expect(await engineeringGrantIssue(cfg,order)).toBeTruthy();
    }
  });
  it("fails closed on transport failure",async()=>{
    vi.stubGlobal("fetch",async()=>{throw Error("offline")});
    expect(await engineeringGrantIssue(cfg,order)).toContain("工单尚未发出");
  });
});
