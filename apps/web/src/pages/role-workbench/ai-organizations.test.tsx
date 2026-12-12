// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AiOrganizations } from "./ai-organizations";

vi.mock("../../lib/query/query", () => ({useQueryUserId: () => "employee"}));
vi.mock("../../lib/query/space-rpc", () => ({useBoundSpaceId: () => "home"}));

it("submits on click, shows progress, and refreshes the new team and roster", async () => {
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const client=new QueryClient();
  const refreshSpaces=vi.fn(async()=>{});
  let done=false;
  let finish!: (value:Response)=>void;
  const pending=new Promise<Response>(resolve=>{finish=resolve;});
  const api=vi.fn(async (_:unknown,init:RequestInit)=>{
    if(init.method==="POST")return pending;
    return Response.json({templates:[{id:"BOT-002",name:"项目经理"}],
      items:done?[{id:"team",name:"测试组",members:[]}]:[]});
  });
  vi.stubGlobal("fetch",api);
  const button=(text:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent===text)!;
  try {
    await act(async()=>root.render(<QueryClientProvider client={client}>
      <AiOrganizations openChat={vi.fn()} refreshSpaces={refreshSpaces}/>
    </QueryClientProvider>));
    await vi.waitFor(()=>expect(button("新建 AI 组织").disabled).toBe(false));
    await act(async()=>button("新建 AI 组织").click());
    for(const el of host.querySelectorAll("input:not([type=checkbox]),textarea")){
      await act(async()=>{
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value")?.set?.call(el,"测试组");
        el.dispatchEvent(new Event("input",{bubbles:true}));
      });
    }
    await act(async()=>button("创建独立空间及成员").click());
    expect(host.querySelector("progress")).toBeTruthy();
    expect(button("创建中…").disabled).toBe(true);
    expect(api.mock.calls.filter(([,init])=>init.method==="POST")).toHaveLength(1);
    expect(JSON.parse(String(api.mock.calls[1]?.[1].body))).toMatchObject({action:"create",members:[{template:"BOT-002"}]});
    done=true;
    await act(async()=>finish(Response.json({id:"team"})));
    await vi.waitFor(()=>expect(host.textContent).toContain("已创建「测试组」"));
    expect(refreshSpaces).toHaveBeenCalledOnce();
    expect(host.querySelector("progress")).toBeNull();
  } finally {
    await act(async()=>root.unmount());
    client.clear();host.remove();vi.unstubAllGlobals();
  }
});
