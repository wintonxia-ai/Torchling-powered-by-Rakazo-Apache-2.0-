import { Button, Input } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import {PromptComparison} from "./PromptComparison";
import { withSpaceHeaders as scopedHeaders } from "../../lib/query/rpc";

export const debugPath = (org: string) =>
  "/api/v1/torchling/bot-debug?org=" + encodeURIComponent(org);
type Settings = { canView: boolean; canExport: boolean; captureUntil: string | null; captureId:string|null; captureRounds:number|null; captureThread:string|null };
type Row = {
  name: string;
  run: string;
  parent_run: string | null;
  conversation: string | null;
  message_ref: string | null;
  task: string;
  attempt: string;
  phase: string;
  model: string;
  provider: string;
  status: number | null;
  at: string;
  bytes: number | null;
  digest: string | null;
  payload_state: string;
  provenance: {
    kind: string;
    id: string;
    fields: string[];
    locations?: { pointer: string; start: number; end: number }[];
    bytes: number;
    digest: string;
  }[];
  fields: { field: string; bytes: number; digest: string }[];
  wire_info: {
    previousAttempt?: string;
    endpoint?: string;
    finishReason?: string;
    usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
    toolNames?: string[];
  };
};
const phases: Record<string, string> = {
  dispatch: "开始发送",
  response: "收到响应头",
  transport_error: "连接失败，接收状态未知",
  sdk_result: "模型调用结束",
  unsupported: "当前协议未采集请求正文",
};
const states: Record<string, string> = {
  legacy: "历史记录仅保留指纹",
  no_body: "传输层未取得字符串正文",
  invalid_json: "正文未能解析为 JSON",
  oversize: "正文超过采集上限",
  capture_off: "发送时未开启正文采集",
  key_unavailable: "空间加密密钥不可用",
  expired: "正文已过期",
};
type Action = "view" | "start" | "stop" | "detail" | "copy" | "export" | "search";
type Delegation={id:string;plan_version:number|null;decision:string|null;decision_reason:string|null;role_name:string|null;origin_task:string|null;kind:string;requester:string;initiator:string;executor:string;created_at:string;parent_run:string;thread:string;source_message:string|null;child_run:string|null;child_state:string|null;return_run:string|null;result_message:string|null;returned_at:string|null;external_task:string|null;gateway_state:string|null;terminal_status:string|null;summary_state:string|null};
const taskStates:Record<string,string>={pending:"等待接单",queued:"已排队",running:"执行中",completed:"已完成",waiting_input:"等待补充",failed:"失败",cancelled:"已取消",submitted:"网关已受理",returned:"网关已回调",rejected:"已拒绝",done:"转交中"};
type Turn={message:string;seq:number;at:string};
type Trace={kind:string;at:string;data:Record<string,unknown>};
type Data = Partial<Settings> & {preview?:string;turns?:Turn[];timeline?:Trace[];message?:string; delegations?: Delegation[];rows?: Row[]; payload?: Record<string, unknown>; error?: string };
const routeNames: Record<string,string> = {DIRECT:"由当前 Bot 回答",ROLE_SWITCH:"使用匹配岗位处理",COLLABORATION:"向其他 Bot 咨询",HANDOFF:"交给其他执行者",WORKFLOW:"编排工作流",CLARIFY:"需要补充信息"};
async function debugResponse(response:Response) {
  if (response.status===401) throw Error("登录已过期，请重新登录后打开调试窗口。");
  if (response.status===403) throw Error("当前账号没有查看这项调试记录的权限。");
  const raw=await response.text();
  if (!raw.trim()) throw Error("调试服务未返回数据，请稍后重试。");
  try { return JSON.parse(raw); } catch { throw Error("调试服务返回了无法读取的数据，请稍后重试。"); }
}
function eventText(e:Trace,bot:string,preview:string|undefined,canView:boolean) {
  const d=e.data;
  switch(e.kind){
    case "收到用户消息": return preview ? "你对「"+bot+"」说：“"+preview+"”" : "「"+bot+"」收到你的消息。"+(canView?"":"当前权限仅可查看事件。");
    case "运行排队":return "「"+bot+"」的这轮请求已进入队列，等待执行。";
    case "开始执行":return "系统开始处理「"+bot+"」的这轮请求。";
    case "运行结束":return "这轮运行已结束，状态为"+(taskStates[String(d.status)]??"未知")+"。";
    case "路由判断":return [d.intent && "识别到的意图："+d.intent,d.fallback?"路由模型未返回有效计划，已使用备用规则。":routeNames[String(d.mode)],d.recipient&&"目标："+d.recipient,d.state==="blocked"&&"执行被拦截"].filter(Boolean).join(" · ");
    case "开始发送":case "收到响应头":case "连接失败，接收状态未知":case "模型调用结束":case "当前协议未采集请求正文": {
      const task=String(d.run).endsWith("/tier-retry")?"重新判断意图":String(d.run).endsWith("/tier")?"判断用户意图":"处理本轮请求";
      const who="「"+(d.bot||bot)+"」调用 "+(d.model||"模型")+" "+task;
      return who+"。"+(e.kind==="开始发送"?"已开始发送请求。":e.kind==="收到响应头"?"已收到服务响应"+(typeof d.http==="number"?"（HTTP "+d.http+"）":"")+"。":e.kind+"。");
    }
    case "发起委派":case "派工被拒绝":return "「"+d.from+"」向「"+d.to+"」派工"+(d.role?"，执行岗位为"+d.role:"")+"。"+(e.kind==="派工被拒绝"?"本次派工未获准。":"");
    case "结果回到主 Bot":return "执行结果已送回「"+d.to+"」的原会话。";
    case "生成工作流草稿":return "已生成第 "+d.revision+" 版工作流草稿。";
    case "关联版本的工作流事件":return "这版工作流记录了一次节点事件，展开技术详情可核对关联记录。";
    default:return e.kind;
  }
}
function Snapshot({ payload, query, output }: { payload: Record<string, unknown>; query: string; output:boolean }) {
  const [part, setPart] = useState("");
  const messages = Object.entries(payload)
    .filter(([k, v]) => ["messages", "input", "contents"].includes(k) && Array.isArray(v))
    .flatMap(([k, v]) =>
      (v as unknown[]).map((message, i) => ({ path: k + "[" + i + "]", message })),
    );
  const json =
    JSON.stringify(part ? messages.find((m) => m.path === part)?.message : payload, null, 2) ?? "";
  const lines = query
    ? json.split("\n").filter((line) => line.toLowerCase().includes(query.toLowerCase()))
    : [json];
  return (
    <div className="space-y-2">
      {messages.length > 0 && (
        <label className="flex items-center gap-2 text-label">
          查看范围
          <select
            aria-label="查看范围"
            className="rounded-lg border bg-background p-1"
            value={part}
            onChange={(e) => setPart(e.target.value)}
          >
            <option value="">完整请求</option>
            {messages.map((m) => (
              <option key={m.path}>{m.path}</option>
            ))}
          </select>
        </label>
      )}
      <pre
        tabIndex={0}
        aria-label={output?"模型输出 JSON":"实际请求 JSON"}
        className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-caption"
      >
        {lines.length ? lines.join("\n") : "没有匹配的行"}
      </pre>
    </div>
  );
}
export function BotDebugPanel({ org, home }: { org: string; home?: string }) {
  const withSpaceHeaders = (init?: HeadersInit) => scopedHeaders(init,home);
  const [reason, setReason] = useState("核对本人 Bot 的对话与执行过程"),
    [rows, setRows] = useState<Row[] | null>(null);
  const [retryLoad,reload]=useState(0);
  const [chats,setChats]=useState<{id:string;bot:string;name:string}[]>([]);
  const [thread,setThread]=useState(""),[count,setCount]=useState(5);
  const [mode,setMode]=useState<"history"|"live">("history");
  const [turns,setTurns]=useState<Turn[]>([]),[picked,setPicked]=useState("");
  const [chatText,setChatText]=useState<{id:string;role:string;at:string;text:string}[]|null>(null);
  const [preview,setPreview]=useState<{id:string;text:string}|null>(null);
  const [timeline,setTimeline]=useState<Trace[]>([]),[refresh,setRefresh]=useState(0);
  const [phase,setPhase]=useState<"dispatch"|"sdk_result">("dispatch");
  const ownedSession=useRef<string|null>(null), epoch=useRef(0);
  const [delegations,setDelegations]=useState<Delegation[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [selected, setSelected] = useState(""),
    [payload, setPayload] = useState<Record<string, unknown> | null>(null);
  const [term, setTerm] = useState(""),
    [query, setQuery] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    setError("");
    fetch(debugPath(org), { headers: withSpaceHeaders(), cache: "no-store",
      signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15000)]) })
      .then(debugResponse)
      .then((d) => {
        if (ctrl.signal.aborted) return;
        if (!d.allowed) { setError("当前账号没有该私人空间的调试权限。"); return; }
        if (d.allowed) {
          setSettings(d); setChats(d.conversations);
          const currentBot=location.pathname.match(/^\/app\/([^/]+)\/?$/)?.[1];
          const live=d.captureUntil && Date.parse(d.captureUntil)>Date.now();
          setThread((live && d.captureThread) || d.conversations.find((t:{bot:string})=>t.bot===currentBot)?.id || d.conversations[0]?.id || "");
          if(live){setCount(d.captureRounds);setMode("live");}
        }
      })
      .catch(() => {if(!ctrl.signal.aborted)setError("暂时无法读取调试会话，请稍后重试。");});
    return () => ctrl.abort();
  }, [org,home,retryLoad]);
  useEffect(()=>{
    function stopOnClose(){
      const id=ownedSession.current;
      if(!id)return;
      ownedSession.current=null;
      void fetch(debugPath(org),{method:"POST",keepalive:true,headers:withSpaceHeaders({"content-type":"application/json"}),
        body:JSON.stringify({action:"stop",reason:"关闭调试窗口",captureId:id})}).catch(()=>{});
    }
    window.addEventListener("pagehide",stopOnClose);
    return ()=>{window.removeEventListener("pagehide",stopOnClose);stopOnClose();};
  },[org]);
  function clear() {
    setPayload(null);
    setQuery("");
    setTerm("");
    setNotice("");
  }
  async function act(action: Action, bodyPhase=phase) {
    if (!reason.trim() || busy) return;
    const ticket=epoch.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const single = ["detail", "copy", "export", "search"].includes(action);
      const r = await fetch(debugPath(org), {
        method: "POST",
        cache: "no-store",
        headers: withSpaceHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          action,
          reason,
          thread,turns:count,mode,captureId:settings?.captureId ?? undefined,phase:bodyPhase,
          attempt: single ? selected : undefined,
        }),
      });
      const d: Data = await debugResponse(r);
      if (single && ticket!==epoch.current) return;
      if (!r.ok) {
        clear();
        if (r.status === 403) {
          setRows(null);
          setSelected("");
        }
        throw Error(d.error || "读取调试记录失败");
      }
      if (d.canView !== undefined) setSettings(d as Settings);
      if (d.rows) {
        setRows(d.rows);setDelegations(d.delegations??[]);
        clear();
        if (!d.rows.some((row) => row.attempt === selected)) setSelected(d.rows[0]?.attempt ?? "");
      }
      if(action==="start" && d.captureId){ownedSession.current=d.captureId;setPicked("");setMode("live");setRefresh(i=>i+1);}
      if(action==="stop"){ownedSession.current=null;setMode("history");setRefresh(i=>i+1);}
      if (action === "start" || action === "stop")
        setNotice(
          action === "start"
            ? "已开始采集。现在可回到自己的 Bot 发送消息。"
            : "已停止采集新请求正文。",
        );
      if (d.payload) {
        const json = JSON.stringify(d.payload, null, 2);
        if (action === "copy") {
          await navigator.clipboard.writeText(json);
          setNotice(phase==="sdk_result"?"已复制模型输出 JSON":"已复制模型请求 JSON");
        } else if (action === "export") {
          const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = "torchling-" + phase + "-" + selected + ".json";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } else {
          setPhase(bodyPhase);setPayload(d.payload);
          setQuery(action === "search" ? term.trim() : "");
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  const groups = new Map<string, Row[]>();
  for (const row of rows ?? []) {
    const g = groups.get(row.attempt);
    if (g) g.push(row);
    else groups.set(row.attempt, [row]);
  }
  const events = (groups.get(selected) ?? []).slice().sort((a, b) => a.at.localeCompare(b.at));
  const request = events.find((e) => e.phase === "dispatch"),
    current = request ?? events[0];
  const captureId=settings?.captureId;
  useEffect(()=>{
    if(!thread || !reason.trim() || count<1)return;
    const ctrl=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const read=async()=>{
      try{
        const response=await fetch(debugPath(org),{method:"POST",cache:"no-store",signal:ctrl.signal,
          headers:withSpaceHeaders({"content-type":"application/json"}),
          body:JSON.stringify({action:"view",thread,turns:count,mode,captureId:captureId??undefined,message:picked||undefined,reason})});
        const data=await debugResponse(response) as Data;
        if(!response.ok)throw Error(data.error||"无法读取对话记录");
        if(ctrl.signal.aborted)return;
        setError("");setPreview(data.canView && data.message && data.preview ? {id:data.message,text:data.preview} : null);
        setTurns(data.turns??[]);setRows(data.rows??[]);setTimeline(data.timeline??[]);setDelegations(data.delegations??[]);
        setSelected(prev=>data.rows?.some(row=>row.attempt===prev)?prev:(data.rows?.[0]?.attempt??""));
        if(!data.canView){setPayload(null);setChatText(null);}
        if(data.canView!==undefined)setSettings(data as Settings);
        if(mode==="live" && data.captureUntil && Date.parse(data.captureUntil)>Date.now())timer=setTimeout(read,2000);
      }catch(e){if(!ctrl.signal.aborted){setRows(null);setTurns([]);setTimeline([]);setDelegations([]);setPayload(null);setChatText(null);setPreview(null);setError(e instanceof Error?e.message:"读取失败");if(mode==="live" && settings?.captureUntil && Date.parse(settings.captureUntil)>Date.now())timer=setTimeout(read,4000);}}
    };
    void read();
    return ()=>{ctrl.abort();clearTimeout(timer);};
  },[org,thread,count,mode,captureId,picked,reason,refresh]);
  useEffect(()=>{epoch.current++;setPayload(null);setQuery("");},[selected,thread,picked,mode]);
  const trace:Trace[]=[...timeline];
  const source=turns.find(t=>t.message===picked)??turns[0];
  if(source)trace.push({kind:"收到用户消息",at:source.at,data:{message:source.message}});
  for(const r of rows??[]){
    trace.push({kind:phases[r.phase]??r.phase,at:r.at,data:{bot:r.name,provider:r.provider,model:r.model,run:r.run,attempt:r.attempt,http:r.status}});
  }
  for(const d of delegations){
    trace.push({kind:d.decision==="denied"?"派工被拒绝":"发起委派",at:d.created_at,data:{from:d.initiator,to:d.kind==="openhands"?"OpenHands":d.executor,role:d.role_name,plan:d.id,decision:d.decision}});
    if(d.returned_at)trace.push({kind:"结果回到主 Bot",at:d.returned_at,data:{to:d.initiator,run:d.return_run,message:d.result_message}});
  }
  const currentTurn=source;
  const botName=chats.find(chat=>chat.id===thread)?.name ?? "当前 Bot";
  const visiblePreview=source && settings?.canView && preview?.id===source.message ? preview.text : undefined;
  useEffect(()=>{epoch.current++;setChatText(null);},[currentTurn?.message]);
  async function showTranscript(){
    if(!currentTurn)return;
    const ticket=epoch.current;setBusy(true);
    try{
      const r=await fetch(debugPath(org),{method:"POST",headers:withSpaceHeaders({"content-type":"application/json"}),cache:"no-store",
        body:JSON.stringify({action:"transcript",reason,thread,message:currentTurn.message})});
      const d=await debugResponse(r); if(ticket!==epoch.current)return;
      if(!r.ok)throw Error(d.error||"读取会话失败");
      setChatText(d.transcript);
    }catch(e){setError(e instanceof Error?e.message:"读取失败");}finally{setBusy(false);}
  }
  const active = settings?.captureUntil && Date.parse(settings.captureUntil) > Date.now();
  if (!settings) return <section className="space-y-3">
    <h2 className="text-heading3 font-semibold">Bot 上下文调试</h2>
    <p role="status">{error || "正在核验调试权限…"}</p>
    {error && <Button onClick={()=>reload(v=>v+1)}>重试</Button>}
  </section>;
  const disabled = busy || !reason.trim() || !thread;
  return (
    <section className="space-y-4" data-testid="bot-debug-center">
      <header>
        <h3 className="text-heading3 font-semibold">Bot 上下文调试</h3>
        <p className="text-body-sm text-muted-foreground">这里仅显示你私人空间中的 Bot。在原聊天窗口继续对话，即可在这里查看模型调用和执行记录。请求与输出快照保留 24 小时。</p>
      </header>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-label">调试会话<select className="rounded-lg border bg-background p-2" value={thread} disabled={!!active||busy}
          onChange={e=>{setThread(e.target.value);setPicked("");setRows(null);}}>{chats.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="grid gap-1 text-label">对话轮数<input className="w-20 rounded-lg border bg-background p-2" type="number" min={1} max={50}
          value={count||""} disabled={!!active||busy} onChange={e=>setCount(Math.max(0,Math.min(50,Math.trunc(Number(e.target.value)))))}
          onBlur={()=>{if(count<1)setCount(1);}}/></label>
        <label className="grid gap-1 text-label">调试用途<Input aria-label="调试用途" disabled={!!active||busy} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <Button variant="outline" disabled={disabled||!!active||count<1} onClick={()=>{setMode("history");setRefresh(i=>i+1);}}>回看最近 {count} 轮</Button>
        {settings?.canView && <Button disabled={busy||(!active && (disabled||count<1))} onClick={()=>void act(active?"stop":"start")}>
          {active?"停止采集":"采集接下来 "+count+" 轮"}</Button>}
      </div>
      <p className="text-body-sm text-muted-foreground" role="status">{mode==="live"?
        (active?(turns.length===count?"已收满轮数，继续跟踪这些轮次的回传":"采集中，已收到 "+turns.length+" / "+count+" 轮")+" · 当前采集有效至 "+new Date(settings!.captureUntil!).toLocaleTimeString():"采集已结束"):
        "历史回看 · 未开启采集的轮次可查看已留存的执行记录。"}</p>
      {error&&<p role="alert">{error}</p>}{notice&&<p>{notice}</p>}
      {turns.length>0&&<label className="block space-y-1 text-label">对话轮次<select aria-label="对话轮次" className="block w-full rounded-lg border bg-background p-2" value={picked} onChange={e=>{setPicked(e.target.value);setRows(null);}}>
        <option value="">跟随最新一轮</option>{turns.map((t,i)=><option key={t.message} value={t.message}>第 {turns.length-i} 轮 · {new Date(t.at).toLocaleString()}</option>)}
      </select></label>}
      {currentTurn && settings?.canView && <div><Button disabled={disabled} variant="outline" onClick={()=>void showTranscript()}>查看本轮对话内容</Button>
        {chatText&&<div className="space-y-2">{chatText.map(m=><p key={m.id} className="whitespace-pre-wrap break-words text-body-sm"><strong>{m.role==="user"?"你":botName}</strong> · {m.text||"本条消息没有文本正文"}</p>)}<details><summary>本轮消息的原始 JSON</summary><pre aria-label="会话输入输出 JSON" className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-caption">{JSON.stringify(chatText,null,2)}</pre></details></div>}</div>}
      {trace.length>0&&<section className="space-y-2"><h4 className="font-medium">执行时间线</h4><ol>{trace.sort((a,b)=>a.at.localeCompare(b.at)).map((e,i)=><li key={i} className="text-body-sm"><div className="border-b py-2"><p className="text-caption text-muted-foreground">{new Date(e.at).toLocaleString()} · {e.kind}</p><p>{eventText(e,botName,visiblePreview,!!settings?.canView)}</p><details className="text-caption text-muted-foreground"><summary>技术详情</summary><pre className="overflow-auto">{JSON.stringify(e.data,null,2)}</pre></details></div></li>)}</ol></section>}
      {rows&&<section className="space-y-2" aria-label="任务委派"><h4 className="font-medium">任务委派</h4>
       {!delegations.length&&<p className="text-caption text-muted-foreground">当前范围还没有委派记录。</p>}
       {delegations.map(d=><details key={d.id} className="rounded-lg border p-3 text-body-sm"><summary>
        {d.initiator} → {d.kind==="openhands"?"OpenHands":d.executor} · {d.decision==="denied"?"派工已拒绝":d.returned_at?"结果已送回":taskStates[d.child_state??d.gateway_state??"queued"]??"等待回执"}
       </summary><div className="mt-2 space-y-1 break-all"><p>发起人 {d.requester} · 派工 {d.initiator} · {new Date(d.created_at).toLocaleString()}</p>
       <p>{d.plan_version ? "执行计划 V"+d.plan_version+" · "+d.id : "历史委派 · 无执行计划记录"}</p>
       {d.plan_version && <><p>派工判定 {d.decision==="admitted"?"通过":"拒绝"} · {d.decision_reason}</p><p>执行岗位 {d.role_name??"未绑定"} · 发起任务 {d.origin_task}</p></>}
       {d.decision!=="denied" && <p>执行 {d.kind==="openhands"?"OpenHands，经 "+d.executor:d.executor} · {d.terminal_status??taskStates[d.child_state??d.gateway_state??"queued"]??"等待回执"}</p>}
       <p>原始运行 {d.parent_run}{d.child_run&&" · 执行运行 "+d.child_run}{d.external_task&&" · 网关任务 "+d.external_task}</p>
       {d.decision!=="denied" && <p>{d.returned_at?"结果已于 "+new Date(d.returned_at).toLocaleString()+" 送回 "+d.initiator+" 的原会话":"尚未收到可回传的结果"}</p>}
       {d.result_message&&<p>回传消息 {d.result_message} · 汇总运行 {d.return_run} · {taskStates[d.summary_state??"queued"]??d.summary_state}</p>}</div></details>)}</section>}
      {rows?.length === 0 && <p>当前筛选范围没有模型请求记录。</p>}
      {groups.size > 0 && (
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-label">模型调用</span>
            <select
              className="block w-full rounded-lg border bg-background p-2 text-body-sm"
              value={selected}
              disabled={busy}
              onChange={(e) => {
                clear();
                setSelected(e.target.value);
              }}
            >
              <option value="">选择一次调用（最近 100 条事件）</option>
              {Array.from(groups, ([id, g]) => (
                <option key={id} value={id}>
                  {new Date(g[0]!.at).toLocaleString()} · {g[0]!.name} · {g[0]!.model} ·{" "}
                  {g[0]!.run.endsWith("/tier-retry")?"重试意图判断":g[0]!.run.endsWith("/tier")?"意图判断":"执行调用"}
                </option>
              ))}
            </select>
          </label>
          {current && (
            <article className="space-y-3 rounded-xl border p-4">
              <h4 className="font-medium">
                {current.provider === current.model
                  ? current.model
                  : current.provider + " · " + current.model}
              </h4>
              <ol className="space-y-1 text-body-sm">
                {events.map((e) => (
                  <li key={e.phase}>
                    {new Date(e.at).toLocaleTimeString()} · {phases[e.phase] ?? e.phase}
                    {e.status ? " · HTTP " + e.status : ""}
                    {e.wire_info.finishReason && " · " + e.wire_info.finishReason}
                    {e.wire_info.usage && (
                      <p>
                        SDK 用量 · 输入 {e.wire_info.usage.input} · 输出 {e.wire_info.usage.output}{" "}
                        · 缓存读取 {e.wire_info.usage.cacheRead} · 缓存写入{" "}
                        {e.wire_info.usage.cacheWrite}
                      </p>
                    )}
                    {!!e.wire_info.toolNames?.length && (
                      <p>模型请求调用的工具 · {e.wire_info.toolNames.join("、")}</p>
                    )}
                  </li>
                ))}
              </ol>
              {settings?.canView && request && <PromptComparison key={[org,selected,reason,settings.captureUntil].join("/")} endpoint={debugPath(org)}
                selected={selected} reason={reason} options={Array.from(groups,([id,g])=>({id,label:g[0]!.name+" · "+g[0]!.model+" · "+id.slice(0,8)}))}/>}
              <details>
                <summary>调用标识与来源</summary>
                <div className="mt-2 space-y-1 break-all text-caption">
                  <p>
                    请求 {selected} · 运行 {current.run} · 任务 {current.task}
                  </p>
                  {current.parent_run && <p>根运行 {current.parent_run}</p>}
                  {current.conversation && <p>会话 {current.conversation}</p>}
                  {current.message_ref && <p>消息 {current.message_ref}</p>}
                  {request?.wire_info.endpoint && <p>接口 {request.wire_info.endpoint}</p>}
                  {request?.wire_info.previousAttempt && (
                    <p>上一次尝试 {request.wire_info.previousAttempt}</p>
                  )}
                  {request?.digest && (
                    <p>
                      原始正文 {request.bytes} 字节 · SHA-256 {request.digest}
                    </p>
                  )}
                  {request?.provenance.map((s, i) => (
                    <p key={i}>
                      {s.kind} · {s.id} ·{" "}
                      {s.locations?.length
                        ? s.locations
                            .map((l) => l.pointer + " [" + l.start + ", " + l.end + ")")
                            .join("、")
                        : s.fields.join("、") || "UNKNOWN · 尚无证据区分裁剪、摘要或未注入"}
                    </p>
                  ))}
                  {request?.fields.map((f) => (
                    <p key={f.field}>
                      {f.field} · {f.bytes} 字节 · {f.digest}
                    </p>
                  ))}
                </div>
              </details>
              {(request?.payload_state === "captured" || events.some(e=>e.phase==="sdk_result" && e.payload_state==="captured")) && settings?.canView ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={disabled || request?.payload_state!=="captured"}
                      onClick={() => (payload && phase==="dispatch" ? clear() : void act("detail","dispatch"))}
                    >
                      {payload && phase==="dispatch" ? "收起请求" : "查看请求 JSON"}
                    </Button>
                    <Button variant="outline" disabled={disabled || !events.some(e=>e.phase==="sdk_result" && e.payload_state==="captured")} onClick={()=>void act("detail","sdk_result")}>查看输出 JSON</Button>
                    {payload && settings.canExport && (
                      <>
                        <Button
                          variant="outline"
                          disabled={disabled}
                          onClick={() => void act("copy")}
                        >
                          复制 JSON
                        </Button>
                        <Button
                          variant="outline"
                          disabled={disabled}
                          onClick={() => void act("export")}
                        >
                          下载 JSON
                        </Button>
                      </>
                    )}
                  </div>
                  {payload && (
                    <>
                      <p className="text-caption text-muted-foreground">
                        [已隐藏] 表示敏感字段或未经确认可展示的来源。
                      </p>
                      <form
                        className="flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void act("search");
                        }}
                      >
                        <Input
                          aria-label="搜索 JSON"
                          placeholder="搜索字段或内容"
                          value={term}
                          onChange={(e) => setTerm(e.target.value)}
                        />
                        <Button type="submit" variant="outline" disabled={disabled}>
                          搜索
                        </Button>
                      </form>
                      <p>{phase==="dispatch"?"模型请求 JSON":"模型输出 JSON · SDK 解码后的可见文本"}</p><Snapshot key={phase} payload={payload} query={query} output={phase==="sdk_result"} />
                    </>
                  )}
                </div>
              ) : (
                <p className="text-caption text-muted-foreground">
                  {states[request?.payload_state ?? ""] ?? "本次调用没有可查看的正文。"}
                </p>
              )}
            </article>
          )}
        </div>
      )}
    </section>
  );
}
