import { Fragment, useEffect, useState } from "react";
import type { UsageRow } from "./AccountUsage";
type Member = {id:string;name:string;email:string};
type Report = {people:Member[];rows:(UsageRow & {uid:string})[]};
const currency = new Intl.NumberFormat("zh-CN",{style:"currency",currency:"CNY",maximumFractionDigits:8});
function totals(rows:UsageRow[]) {
  return rows.reduce((a,r)=>({tokens:a.tokens+BigInt(r.tokens),calls:a.calls+r.calls,
    cny:a.cny+Number(r.cny),pending:a.pending+r.unpriced,missing:a.missing+r.missingTokens}),
    {tokens:0n,calls:0,cny:0,pending:0,missing:0});
}
function Figures({rows}:{rows:UsageRow[]}) {
  const t=totals(rows);
  return <><td>{t.calls.toLocaleString("zh-CN")}</td><td>{t.tokens.toLocaleString("zh-CN")}{t.missing>0 && <small className="block">另有 {t.missing} 笔缺用量</small>}</td>
    <td>{t.pending>0 && t.calls===t.pending ? "待计价" : currency.format(t.cny)}{t.pending>0 && <small className="block">{t.pending} 笔待计价</small>}</td></>;
}
export function CompanyUsageTable({organizationId}:{organizationId?:string}={}){
  const [report,setReport]=useState<Report|null>(null),[error,setError]=useState(""),[version,setVersion]=useState(0),[expanded,setExpanded]=useState<string|null>(null);
  useEffect(()=>{
    const ac=new AbortController();setReport(null);setError("");
    fetch("/api/v1/torchling/workspaces?view=enterpriseUsage"+(organizationId?"&organization="+encodeURIComponent(organizationId):""),{signal:ac.signal,cache:"no-store"})
      .then(async r=>{if(!r.ok)throw Error(r.status===403?"仅企业管理员可查看":"读取用量失败"); return r.json();})
      .then(result=>{if(!ac.signal.aborted)setReport(result);}).catch(e=>{if(!ac.signal.aborted)setError(e.message);});
    return ()=>ac.abort();
  },[version,organizationId]);
  const groups=new Map<string,UsageRow[]>();
  for(const row of report?.rows??[]){const existing=groups.get(row.uid);if(existing)existing.push(row);else groups.set(row.uid,[row]);}
  const members=new Map((report?.people??[]).map(p=>[p.id,p]));
  for(const id of groups.keys())if(!members.has(id))members.set(id,{id,name:"历史账户",email:""});
  return <section><div className="mb-4 flex items-center justify-between"><h2 className="font-medium">企业用量</h2>
    <button className="text-sm underline" onClick={()=>setVersion(v=>v+1)}>刷新</button></div>
    {report ? <div className="overflow-x-auto"><table className="w-full text-left text-sm tabular-nums [&_td]:border-b [&_td]:py-2 [&_th]:py-2 [&_td]:pr-3">
      <thead><tr><th>账户</th><th>调用次数</th><th>累计 Token</th><th>人民币估算</th></tr></thead>
      <tbody><tr className="font-semibold"><td>企业合计</td><Figures rows={report.rows}/></tr>
        {[...members.values()].map(p=><Fragment key={p.id}><tr><td><button aria-expanded={expanded===p.id} className="text-left hover:underline" onClick={()=>setExpanded(expanded===p.id?null:p.id)}>{p.name||p.email}<span className="block text-xs text-muted-foreground">{p.email||p.id}</span></button></td><Figures rows={groups.get(p.id)??[]}/></tr>
          {expanded===p.id && ((groups.get(p.id)??[]).length ? groups.get(p.id)!.map(r=><tr className="text-muted-foreground" key={r.family+r.model}><td className="pl-3">{r.family} · {r.model}</td><Figures rows={[r]}/></tr>) : <tr><td colSpan={4}>暂无调用</td></tr>)}
        </Fragment>)}
      </tbody></table></div> : <p role="status">{error||"正在读取企业用量…"}</p>}
  </section>;
}
