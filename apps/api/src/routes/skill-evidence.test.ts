import {describe,expect,it} from "vitest";
import {skillEvidence} from "./skills/skill-evidence.js";

const pkg={id:"SK-001",version:"1.0.0",cases:[{id:"a"},{id:"b"}]};
const a={action:"tested",caseId:"a",result:"pass" as const,verifiedOutput:true,runId:"one",outputHash:"1".repeat(64),note:"checked"};
const b={...a,caseId:"b",runId:"two"};
describe("versioned skill evidence",()=>{
  it("allows an exact reviewed snapshot, including JSONB key reordering",()=>{
    const proof=skillEvidence(pkg,[b,a]);
    const snapshot=proof.rows.map(r=>Object.fromEntries(Object.entries(r).reverse()));
    expect(proof.matches(snapshot)).toBe(true);
    expect(proof.matches(null)).toBe(false);
    expect(skillEvidence({...pkg,version:"1.1.0"},[a,b]).matches(snapshot)).toBe(false);
    expect(skillEvidence(pkg,[{...a,note:"changed"},b]).matches(snapshot)).toBe(false);
    expect(skillEvidence(pkg,[{...a,runId:"new"},b]).matches(snapshot)).toBe(false);
  });
  it("blocks an incomplete, duplicated or rejected test set",()=>{
    for(const events of [[],[a],[a,{...b,runId:a.runId}],[{...a,action:"rejected"},a,b],
      [{...a,result:"fail" as const},a,b],[{...a,verifiedOutput:false},b],[{...a,outputHash:"bad"},b],
      [{...a,note:"  "},b],[{...a,runId:null},b]]) expect(skillEvidence(pkg,events).complete).toBe(false);
    expect(skillEvidence(pkg,[a,b,{...a,action:"rejected"}]).complete).toBe(true);
  });
});
