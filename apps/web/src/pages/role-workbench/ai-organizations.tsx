import { Button, Input, OptionSelect, Textarea } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useQueryUserId } from "../../lib/query/query";
import { useBoundSpaceId } from "../../lib/query/space-rpc";

type Kind="custom"|"evolution"|"coding";
type Team={id:string;space:string;leader:string;name:string;kind:Kind;charter:string;revision:number;members:{id:string;name:string;template:string}[];retrospective?:{workflow:string;node:string;reason:string;failures:number;lastFailure:string;laterCompletions:number}[];pending:{id:string;charter:string}|null};
type Template={id:string;name:string;role:string;skills:string[];workflow:string[]};
const presets={custom:["BOT-002"],evolution:["BOT-E01","BOT-E02"],coding:["BOT-002","BOT-005","BOT-007","BOT-C01"]};
const labels={custom:"自定义组织",evolution:"进化组织",coding:"软件研发组织"};
async function request<T>(space:string|undefined|null,op?:object):Promise<T>{
  const response=await fetch("/api/v1/torchling/ai-organizations",{method:op?"POST":"GET",cache:"no-store",
    headers:{...(space?{"x-rakazo-space-id":space}:{}),...(op?{"content-type":"application/json"}:{})},body:op?JSON.stringify(op):undefined});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Error(data?.error||(op?"未能确认保存结果，请重试。":"暂时无法读取 AI 组织"));
  return data;
}
export function AiOrganizations({openChat,refreshSpaces}:{refreshSpaces:()=>Promise<void>;openChat:(space:string,bot:string)=>void}){
  const space=useBoundSpaceId(),user=useQueryUserId();
  const query=useQuery({queryKey:["ai-organizations",user,space],queryFn:()=>request<{items:Team[];templates:Template[]}>(space),retry:false,refetchOnMount:"always"});
  const [creating,create]=useState(false),[kind,setKind]=useState<Kind>("custom"),[name,setName]=useState(""),[charter,setCharter]=useState("");
  const [members,select]=useState<string[]>(presets.custom),[requestId,setRequest]=useState(""),[editing,edit]=useState<Team|null>(null);
  const [busy,working]=useState(false),[error,fail]=useState("");
  const [notice,announce]=useState("");
  const [syncing,sync]=useState(false);
  async function save(){
    if(busy)return;
    working(true);fail("");announce("");
    try{
      const saved=await request<{id:string}>(space,editing?{action:"propose",id:editing.id,revision:editing.revision,charter}:
        {action:"create",kind,name,charter,members:members.map(template=>({template})),requestId});
      if(!saved.id) throw Error("未能确认提交结果，请重试。");
      sync(true);
      const [list,sidebar]=await Promise.all([
        query.refetch(), editing?Promise.resolve(true):refreshSpaces().then(()=>true,()=>false)
      ]);
      const team=list.data?.items.find(item=>item.id===saved.id);
      const message=editing?"组织纲领变更草稿已保存。":team
        ? `已创建「${team.name}」，共 ${team.members.length} 名成员。`
        : `已创建「${name.trim()}」。`;
      announce(message+(!sidebar || list.isError || (!editing && !team)?"列表未完全刷新，请刷新页面查看，无需再次创建。":""));
      create(false);edit(null);
    }catch(e){fail(e instanceof Error?e.message:"保存失败");}finally{working(false);sync(false);}
  }
  const catalog=query.data?.templates??[];
  return <div className="flex-1 space-y-5 overflow-auto p-5">
    <div className="flex items-center justify-between"><h2 className="text-heading3 font-semibold">我的 AI 组织</h2>
      {!creating&&!editing&&<Button disabled={!query.data} onClick={()=>{announce("");setName("");setCharter("");setKind("custom");select(presets.custom);setRequest(crypto.randomUUID());fail("");create(true);}}>新建 AI 组织</Button>}</div>
    {notice&&<p role="status" className="rounded-lg bg-muted px-4 py-3">{notice}</p>}
    {query.error&&<p role="alert">{query.error.message} <Button size="xs" onClick={()=>void query.refetch()}>重试</Button></p>}
    {query.isPending&&<p>正在读取组织…</p>}
    {(creating||editing)?<form aria-busy={busy} className="max-w-2xl space-y-4" onSubmit={e=>{e.preventDefault();void save();}}>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
      {creating&&<><div className="space-y-1"><div>组织模板</div>
        <OptionSelect aria-label="组织模板" className="w-full" value={kind}
          onValueChange={value=>{const k=value as Kind;setKind(k);select(presets[k]);}}
          options={(Object.keys(labels) as Kind[]).map(k=>({value:k,label:labels[k]}))}/></div>
        <label className="block">组织名称<Input required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label></>}
      <label className="block">组织纲领<Textarea required maxLength={4000} placeholder="这个组织要完成什么目标？负责人可以协调哪些工作？" value={charter} onChange={e=>setCharter(e.target.value)}/></label>
      {creating&&<><div className="space-y-1"><div>负责人</div>
        <OptionSelect aria-label="负责人" className="w-full" value={members[0]??null}
          onValueChange={value=>select([value,...members.slice(1).filter(m=>m!==value)])}
          options={catalog.map(t=>({value:t.id,label:t.name}))}/></div>
      <fieldset className="grid gap-2 sm:grid-cols-2"><legend>其他成员</legend>{catalog.filter(t=>t.id!==members[0]).map(t=><label key={t.id}><input type="checkbox" checked={members.includes(t.id)} onChange={e=>select(e.target.checked?[...members,t.id]:members.filter(m=>m!==t.id))}/> {t.name}</label>)}</fieldset></>}
      </fieldset>
      {busy&&<div role="status" className="space-y-2">
        <p>{syncing?"正在刷新组织列表…":editing?"正在保存变更草稿…":`正在创建独立空间并配置 ${members.length} 名成员…`}</p>
        <progress aria-label={editing?"保存进度":"组织创建进度"} className="block h-2 w-full accent-primary"/>
      </div>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy||!charter.trim()||(!editing&&(!name.trim()||!members[0]))}>
          {busy?(editing?"保存中…":"创建中…"):editing?"保存变更草稿":"创建独立空间及成员"}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={()=>{create(false);edit(null);fail("");}}>取消</Button></div>
      {error&&<p role="alert">{error}</p>}
    </form>: <>{query.data?.items.length===0&&<p>还没有私人 AI 组织。创建时可选择负责人、成员和岗位模板。</p>}
    {query.data?.items.map(team=><section key={team.id} className="space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">{team.name}</h3><p className="whitespace-pre-wrap">{team.charter}</p>
      <details><summary>成员与初始能力 · {team.members?.length??0} 人</summary>{team.members?.map(m=>{const t=catalog.find(x=>x.id===m.template);
        return <div className="mt-2 border-t pt-2" key={m.id}><strong>{m.name}{m.id===team.leader?" · 负责人":""}</strong><p>初始岗位 · {t?.role}</p><p>推荐技能 · {t?.skills.join("、")}</p><p>工作流建议 · {t?.workflow.join(" → ")}</p></div>;})}</details>
      <details>
        <summary className="cursor-pointer">工作流复盘 · 近 30 天</summary>
        {team.retrospective?.length ? <>
          <p className="mt-2 text-sm text-muted-foreground">按最近失败时间列出最多 5 个节点。限制生效也可能产生失败记录，请核对后再决定是否调整。</p>
          {team.retrospective.map((row,i)=><div className="mt-2 border-t pt-2" key={i}>
            <strong>{row.workflow} · {row.node}</strong>
            <p>{row.reason} · 失败 {row.failures} 次 · 此后完成 {row.laterCompletions} 次</p>
            <p className="text-sm text-muted-foreground">最近失败于 {new Date(row.lastFailure).toLocaleString()}。{row.failures>1?"建议复核重复失败的输入和授权。":""}复盘不会自动修改技能或权限。</p>
          </div>)}
        </> : <p className="mt-2 text-sm text-muted-foreground">{team.retrospective?"近 30 天未记录失败节点。":"暂无复盘数据。"}</p>}
      </details>
      {team.pending&&<aside className="rounded-lg bg-muted p-3"><p>待确认纲领 · {team.pending.charter}</p><p>请在本组织负责人会话中发送以下文字：</p><code className="select-all">确认组织纲领 {team.pending.id}</code></aside>}
      <div className="flex gap-2"><Button size="sm" onClick={()=>openChat(team.space,team.leader)}>进入负责人会话</Button>
      <Button size="sm" variant="outline" onClick={()=>{announce("");edit(team);setCharter(team.pending?.charter??team.charter);fail("");}}>编辑组织纲领</Button></div>
    </section>)}</>}
  </div>;
}
