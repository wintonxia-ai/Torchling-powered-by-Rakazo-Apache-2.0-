import {Button} from "@rakazo/ui-web";
import {useState} from "react";

export type PendingWorkflow = {leader:string;summary:string;command:string};
export function WorkflowConfirmation({pending}:{pending:PendingWorkflow}){
 const [hint,show]=useState("");
 return <section className="my-3 space-y-2 rounded-xl border p-4 text-body-sm" aria-live="polite">
   <h4 className="font-semibold">{pending.summary}</h4>
   <p>等待本人确认。请在 15 分钟内打开「{pending.leader}」的对话，单独发送下方指令。请先核对操作和版本。</p>
   <div className="flex flex-wrap items-center gap-2">
     <code className="select-all break-all rounded-lg bg-muted p-2">{pending.command}</code>
     <Button size="sm" variant="outline" onClick={async()=>{
       try{await navigator.clipboard.writeText(pending.command);show("已复制，尚未执行");}
       catch{show("请选中并复制指令");}
     }}>复制确认指令</Button>
     {hint&&<span>{hint}</span>}
   </div>
 </section>;
}
