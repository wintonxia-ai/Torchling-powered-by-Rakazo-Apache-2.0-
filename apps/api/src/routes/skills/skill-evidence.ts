import { isDeepStrictEqual } from "node:util";
import type { TorchSkillEvent } from "@rakazo/contracts";

type Test = Pick<TorchSkillEvent, "action"|"caseId"|"result"|"verifiedOutput"|"runId"|"outputHash"|"note">;

// Events arrive newest first. An old pass must not hide a failure or a rejection.
export function skillEvidence(
  pkg: { id:string; version:string; cases:readonly {id:string}[] },
  history:readonly Test[],
) {
  const end=history.findIndex(e=>e.action==="rejected");
  const current=end<0 ? history : history.slice(0,end);
  const rows=pkg.cases.flatMap(({id})=>{
    const e=current.find(event=>event.action==="tested" && event.caseId===id);
    if(e?.result!=="pass" || !e.verifiedOutput || !e.runId || !e.outputHash ||
       !/^[a-f0-9]{64}$/.test(e.outputHash) || !e.note.trim()) return [];
    return [{skill:pkg.id,version:pkg.version,caseId:id,runId:e.runId,outputSha256:e.outputHash,reviewSummary:e.note}];
  });
  const complete=rows.length>0 && rows.length===pkg.cases.length &&
    new Set(rows.map(r=>r.caseId)).size===rows.length && new Set(rows.map(r=>r.runId)).size===rows.length;
  return {rows,complete,matches:(snapshot:unknown)=>complete && isDeepStrictEqual(rows,snapshot)};
}
