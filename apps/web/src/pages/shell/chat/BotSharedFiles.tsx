import { useEffect, useRef, useState } from "react";
import { ATTACHMENT_MAX_BYTES } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { Download, FileText, FolderOpen, Upload } from "lucide-react";

type SharedFile = {id:string; name:string; bytes:number; createdAt:string};

export function BotSharedFiles({url,canEdit}:{url:string;canEdit:boolean}) {
  const [files,setFiles]=useState<SharedFile[]>([]);
  const [loaded,setLoaded]=useState(false), [revision,refresh]=useState(0);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    const abort=new AbortController();
    setLoaded(false);setError("");
    void fetch(url,{signal:abort.signal,cache:"no-store"}).then(async r=>{
      if(!r.ok) throw Error("无法读取岗位共享文件");
      const data=await r.json();
      if(!abort.signal.aborted){setFiles(data.files);setLoaded(true);}
    }).catch(e=>{if(!abort.signal.aborted){setFiles([]);setLoaded(true);setError(e.message);}});
    return ()=>abort.abort();
  },[url,revision]);
  async function publish(file: File){
    if(!file.size || file.size>ATTACHMENT_MAX_BYTES){setError("请选择非空文件，单个文件最大 10 MB。");return;}
    await change(url,{method:"POST",headers:{"content-type":"application/octet-stream","x-file-name":encodeURIComponent(file.name)},body:file});
  }
  async function change(path:string,options:RequestInit){
    setBusy(true);setError("");
    try{
      const r=await fetch(path,options);
      if(!r.ok)throw Error((await r.json()).error || "操作未完成");
      refresh(n=>n+1);
    }catch(e){setError(e instanceof Error?e.message:"操作未完成");}
    finally{setBusy(false);}
  }
  return <section aria-label="岗位共享文件" className="mx-auto w-full max-w-3xl px-5 py-6 sm:py-9">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-semibold">共享文件</h2><p className="mt-1 text-sm text-muted-foreground">供能访问此岗位的同事下载。</p></div>
      {canEdit && <><input ref={input} type="file" aria-label="选择要共享的文件" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void publish(f);}}/>
        <Button size="sm" disabled={busy} onClick={()=>input.current?.click()}><Upload size={15}/>{busy?"处理中…":"发布文件"}</Button></>}
    </div>
    {error && <div role="alert" className="mb-4 text-sm">{error} <button className="underline" onClick={()=>refresh(n=>n+1)}>重新加载</button></div>}
    {!loaded ? <p role="status">正在读取文件…</p> : files.length ? <ul className="divide-y rounded-2xl border bg-background">
      {files.map(f=><li className="flex items-center gap-3 px-4 py-3" key={f.id}>
        <FileText size={20} className="shrink-0 text-muted-foreground"/>
        <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{f.name}</p><p className="mt-1 text-xs text-muted-foreground">
          {f.bytes<1024?f.bytes+" B":f.bytes<1048576?Math.ceil(f.bytes/1024)+" KB":(f.bytes/1048576).toFixed(1)+" MB"} · {new Date(f.createdAt).toLocaleDateString("zh-CN")}</p></div>
        <a className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm hover:bg-muted" download={f.name} aria-label={"下载 "+f.name} href={url+"/"+f.id}><Download size={16}/>下载</a>
        {canEdit && <button type="button" className="text-xs text-muted-foreground hover:underline" disabled={busy} onClick={()=>{if(window.confirm("从本岗位撤下「"+f.name+"」？"))void change(url+"/"+f.id,{method:"DELETE"});}}>撤下</button>}
      </li>)}</ul> : !error && <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-5 py-12 text-center">
        <FolderOpen size={28} className="text-muted-foreground"/><h3 className="font-medium">暂无共享文件</h3>
        <p className="text-sm text-muted-foreground">{canEdit?"可发布岗位手册、表格或模板，单个文件最大 10 MB。":"岗位负责人发布资料后，可以在这里下载。"}</p></div>}
  </section>;
}
