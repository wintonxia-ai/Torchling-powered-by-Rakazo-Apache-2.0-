import { useEffect, useState } from "react";
export type UsageRow = {family:string; model:string; calls:number; tokens:string; cny:string; missingTokens:number; unpriced:number};
type Row = UsageRow;
const money = new Intl.NumberFormat("zh-CN",{style:"currency",currency:"CNY",maximumFractionDigits:8});
function Metrics({rows}:{rows:Row[]}) {
  const tokens = rows.reduce((n,r)=>n+BigInt(r.tokens),0n);
  const yuan = rows.reduce((n,r)=>n+Number(r.cny),0);
  const pending = rows.reduce((n,r)=>n+r.unpriced,0);
  const missing = rows.reduce((n,r)=>n+r.missingTokens,0);
  return <span className="text-sm tabular-nums">{tokens.toLocaleString("zh-CN")} Token · {pending ? "已计价 " : ""}{money.format(yuan)}{pending>0 && ` · ${pending} 笔待计价`}{missing>0 && ` · ${missing} 笔用量未返回`}</span>;
}
export function AccountUsage() {
  const [open,setOpen]=useState(false),[rows,setRows]=useState<Row[]|null>(null),[error,setError]=useState(false);
  useEffect(()=>{
    if(!open) return;
    const ac=new AbortController();setRows(null);setError(false);
    fetch("/api/v1/torchling/workspaces?view=usage",{cache:"no-store",signal:ac.signal})
      .then(async r=>{if(!r.ok) throw Error();return r.json();})
      .then(data=>{if(!ac.signal.aborted)setRows(data.rows);}).catch(()=>{if(!ac.signal.aborted)setError(true);});
    return ()=>ac.abort();
  },[open]);
  return <details className="mt-3 rounded-xl border px-4 py-3" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">本账户用量与费用</summary>
    {open && (rows ? <div className="mt-3 space-y-3"><div>累计用量与人民币估算　<Metrics rows={rows}/></div>
      {["小米 MiMo","GLM","DeepSeek","其他模型"].map(f=>{
        const group=rows.filter(r=>r.family===f);
        if(f==="其他模型" && !group.length)return null;
        return <div key={f} className="border-t pt-2"><div className="flex flex-wrap justify-between gap-2"><span>{f}</span><Metrics rows={group}/></div>
          {group.map(r=><div key={r.model} className="mt-1 flex flex-wrap justify-between gap-2 text-sm text-muted-foreground"><span>{r.model} · {r.calls} 次</span><Metrics rows={[r]}/></div>)}</div>;
      })}</div> : <p role="status">{error?"无法读取用量，请收起后重试":"正在读取用量…"}</p>)}
  </details>;
}
