import {useEffect, useState} from "react";
import {Button, Input, writeClipboard} from "@rakazo/ui-web";
import {withSpaceHeaders} from "../../lib/query/rpc";
import {useIdentityConfirmation} from "../account/ConfirmIdentityDialog";
import {SettingsGroup, SettingsRow} from "./SettingsRows";

const path="/api/v1/torchling/directory-credentials";
type Key={id:string;name:string;created_at:string};
async function read<T>(op?:object, signal?:AbortSignal):Promise<T>{
  const r=await fetch(path,{cache:"no-store",signal,method:op?"POST":"GET",
    headers:withSpaceHeaders(op?{"content-type":"application/json"}:{}),body:op?JSON.stringify(op):undefined});
  const data=await r.json();
  if(!r.ok)throw Object.assign(new Error(data.error??"平台凭据请求失败"),{code:data.code});
  return data;
}
export function DirectoryCredentialsSettings(){
  const [keys,setKeys]=useState<Key[]>([]),[token,setToken]=useState(""),[name,setName]=useState("YS-EES");
  const [notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[revision,refresh]=useState(0);
  const [confirm,setConfirm]=useState<string|null>(null);
  const {withIdentityConfirmation,identityDialog}=useIdentityConfirmation();
  useEffect(()=>{
    const ctrl=new AbortController();
    read<{credentials:Key[]}>(undefined,ctrl.signal).then(d=>{if(!ctrl.signal.aborted)setKeys(d.credentials);})
      .catch(e=>{if(!ctrl.signal.aborted)setNotice(e.message);});
    return ()=>ctrl.abort();
  },[revision]);
  async function change(id?:string){
    setBusy(true);setNotice("");setToken("");
    try{
      if(id){await read({action:"revoke",id});setConfirm(null);setNotice("已撤销，旧凭据已失效。");}
      else {const key=await withIdentityConfirmation(()=>read<{token:string}>({action:"create",name:name.trim()}));setToken(key.token);}
      refresh(v=>v+1);
    }catch(e){setNotice(e instanceof Error?e.message:"操作失败");}finally{setBusy(false);}
  }
  return <SettingsGroup title="平台凭据（Bot 目录只读）" data-testid="directory-credentials">
    <SettingsRow label="供 YS-EES 同步当前账号可见的 Bot 名称、编号和归属用户">
      <div className="mt-2 flex gap-2"><Input aria-label="目录凭据名称" value={name} maxLength={80} onChange={e=>setName(e.target.value)}/>
        <Button size="sm" disabled={busy||!name.trim()} onClick={()=>void change()}>创建目录凭据</Button></div>
      {token && <div className="mt-3 space-y-2"><p>完整凭据仅在本次创建后显示。</p>
        <Input aria-label="新目录凭据" readOnly value={token}/>
        <Button size="sm" onClick={async()=>{setNotice(await writeClipboard(token)?"已复制凭据":"请选中上方凭据手动复制");}}>复制凭据</Button>
        <Button variant="ghost" size="sm" onClick={()=>setToken("")}>收起凭据</Button></div>}
      {notice && <p role="status">{notice}</p>}
    </SettingsRow>
    {keys.map(k=><SettingsRow key={k.id} label={k.name} description={new Date(k.created_at).toLocaleString()}
      control={confirm===k.id?<div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={()=>void change(k.id)}>确认撤销</Button>
        <Button size="sm" variant="ghost" onClick={()=>setConfirm(null)}>取消</Button></div>
        :<Button size="sm" variant="ghost" onClick={()=>setConfirm(k.id)}>撤销</Button>}/>)}
    {identityDialog}
  </SettingsGroup>;
}
