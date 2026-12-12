import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ensureAiDataConsent } from "@rakazo/core";
import type { AiConsentStatus } from "@rakazo/contracts";
import { promptDataConsent } from "../../../lib/calls/voice-consent";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import { PublicBotGuide, type PublicGuide } from "./PublicBotGuide";
import { EnterpriseModelPicker } from "./EnterpriseModelPicker";
import { BotSpecs } from "./BotSpecs";
import { BotSharedFiles } from "./BotSharedFiles";
import { BookOpen, FolderOpen, MessageCircle } from "lucide-react";
import { BotAvatar, Button, Input, OptionSelect } from "@rakazo/ui-web";
type Turn = {
  id: string;
  text: string;
  answer: string | null;
  state: "pending" | "done" | "failed";
};
async function request<T>(url: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok)
    throw new Error(response.status === 403 ? "没有查看权限" : "请求未完成，请重试");
  return response.json();
}
function Messages({ turns }: { turns: Turn[] }) {
  return (
    <ol className="space-y-4">
      {turns.map((t) => (
        <li key={t.id} className="space-y-2">
          <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-xl bg-muted px-3 py-2">
            {t.text}
          </p>
          {t.state === "done" ? (
            <div className="w-fit min-w-0 max-w-full wrap-anywhere rounded-2xl bg-muted px-4 py-2.5 text-body-lg leading-relaxed">
              <ChatMarkdown>{t.answer ?? ""}</ChatMarkdown>
            </div>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              {t.state === "failed" ? "本次回复未完成" : "已提交，等待回复…"}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
export function Review({ url }: { url: string }) {
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]),
    [id, setId] = useState(""),
    [reason, setReason] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    void request<{ conversations: typeof people }>(url + "/directory", undefined, ac.signal)
      .then((r) => setPeople(r.conversations))
      .catch(() => {
        if (!ac.signal.aborted) setError("无法读取会话目录");
      });
    return () => ac.abort();
  }, [url]);
  return (
    <section className="space-y-2 border-t py-3">
      <h3>会话查阅（只读）</h3>
      <OptionSelect
        aria-label="选择会话"
        options={people.map((p) => ({ value: p.id, label: p.name }))}
        value={id || null}
        onValueChange={setId}
      />
      <Input
        aria-label="查看原因"
        placeholder="查看原因"
        value={reason}
        maxLength={180}
        onChange={(e) => setReason(e.target.value)}
      />
      {error}
      <Inspection key={id + "-" + reason} url={url} id={id} reason={reason} />
    </section>
  );
}
function Inspection({ url, id, reason }: { url: string; id: string; reason: string }) {
  const [turns, setTurns] = useState<Turn[]>([]),
    [opened, setOpened] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function read(older: boolean) {
    setBusy(true);
    try {
      const r = await request<{ turns: Turn[] }>(url + "/review", {
        conversation: id,
        reason,
        ...(older ? { before: turns[0]?.id } : {}),
      });
      setTurns(older ? [...r.turns, ...turns] : r.turns);
      setOpened(true);
      setError(r.turns.length ? "" : "没有更多记录");
    } catch {
      setTurns([]);
      setError("无法查看");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" disabled={busy || !id || !reason.trim()} onClick={() => void read(false)}>
        记录原因并查看
      </Button>
      {opened && turns.length >= 60 && (
        <Button size="sm" disabled={busy} onClick={() => void read(true)}>
          更早的记录
        </Button>
      )}
      <p role="status">{error}</p>
      <Messages turns={turns} />
    </>
  );
}
export function CompanyPrivateChat({
  bot,
  name,
  openMenu,
}: {
  bot: string;
  name: string;
  openMenu: () => void;
}) {
  const url = "/api/v1/torchling/company-bots/" + encodeURIComponent(bot) + "/private-chat";
  const [guide,setGuide] = useState<PublicGuide | null>(null);
  const [showGuide,setShowGuide] = useState(true);
  const [loaded,setLoaded] = useState(false);
  const [panel,setPanel]=useState<"chat"|"files"|"specs">("chat");
  const composer = useRef<HTMLInputElement>(null);
  useEffect(()=>{ if (!showGuide && panel==="chat") composer.current?.focus(); },[showGuide,panel]);
  const [turns, setTurns] = useState<Turn[]>([]),
    [older, setOlder] = useState<Turn[]>([]),
    [more, setMore] = useState(true),
    [representative, setRepresentative] = useState(false),
    [canSend, setCanSend] = useState(false),
    [reviewer, setReviewer] = useState(false),
    [review, setReview] = useState(false);
  const [text, setText] = useState(""),
    [nonce, setNonce] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const r = await request<{
          turns: Turn[];
          reviewer: boolean;
          guide: PublicGuide | null;
          representative: boolean;
          canSend: boolean;
        }>(url, undefined, ac.signal);
        if (ac.signal.aborted) return;
        setLoaded(true);
        setGuide(r.guide);
        setTurns(r.turns);
        setReviewer(r.reviewer);
        setRepresentative(r.representative);
        setCanSend(r.canSend);
        setError("");
        if (r.turns.some((t) => t.state === "pending"))
          timer = setTimeout(() => void refresh(), 950);
      } catch {
        if (!ac.signal.aborted) {
          setTurns([]);
          setOlder([]);
          setLoaded(true);
          setGuide(null);
          setReviewer(false);
          setCanSend(false);
          setRepresentative(false);
          setReview(false);
          setError("无法读取私聊");
        }
      }
    }
    void refresh();
    return () => {
      ac.abort();
      clearTimeout(timer);
    };
  }, [url, revision]);
  const all = Array.from(new Map([...older, ...turns].map((t) => [t.id, t])).values());
  const viewport = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const readingTop = useRef(0);
  const [paused, setPaused] = useState(false);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (el) el.scrollTop = follow.current ? el.scrollHeight : readingTop.current;
  }, [loaded, panel, showGuide, turns]);
  function latest() {
    follow.current = true;
    setPaused(false);
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }
  async function earlier() {
    if (!all.length) return;
    setBusy(true);
    try {
      const r = await request<{ turns: Turn[] }>(url + "?before=" + all[0]?.id);
      follow.current = false;
      setPaused(true);
      setOlder([...r.turns, ...all]);
      setMore(r.turns.length === 60);
    } catch {
      setError("无法读取更早消息");
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    if (busy || !canSend || !text.trim()) return;
    setBusy(true);
    try {
      await ensureAiDataConsent({uses:["model"], status:()=>request<AiConsentStatus>(url+"/consent"),
        prompt:(recipient,privacyUrl)=>promptDataConsent(recipient,privacyUrl),allow:input=>request(url+"/consent",input)});
      await request(url, { nonce, text });
      setText("");
      setNonce(crypto.randomUUID());
      setRevision((n) => n + 1);
    } catch {
      setError("发送未确认，可重试");
    } finally {
      setBusy(false);
    }
  }
  if (!loaded) return <p role="status" className="p-5 text-sm text-muted-foreground">正在读取岗位介绍…</p>;
  if (guide && showGuide) return <main className="min-h-0 flex-1 overflow-y-auto bg-background">
    <PublicBotGuide bot={bot} name={name} guide={guide} hasHistory={turns.length>0}
      onSpecs={()=>{setPanel("specs");setShowGuide(false);}}
      onFiles={()=>{setPanel("files");setShowGuide(false);}}
      onChat={draft=>{ setPanel("chat"); if(draft) { setText(draft); setNonce(crypto.randomUUID()); } setShowGuide(false); }}
      onSave={async (fields,revision)=>{
        const result = await fetch(url+"/guide", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...fields,revision})});
        if(!result.ok) throw new Error(result.status===409?"介绍已被更新，请刷新后重新编辑。":"保存失败，请确认岗位管理权限后重试。");
        const saved = await result.json();
        setGuide({...guide,...fields,revision:saved.revision});
      }}/>
  </main>;
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header className="border-b bg-background"><div className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-2 px-4 py-3 sm:gap-3">
        <Button className="md:hidden" variant="ghost" size="sm" onClick={openMenu}>
          空间
        </Button>
        {guide && <BotAvatar color={guide.color} avatarSet={guide.avatarSet} identity={bot} size={32}/>}
        <h2 className="mr-auto min-w-0 break-words font-semibold">
          {name} · {representative ? "岗位对话" : "私聊"}
        </h2>
        {guide && <Button variant="outline" size="sm" onClick={()=>setShowGuide(true)}>岗位介绍</Button>}
        {canSend && panel==="chat" && <EnterpriseModelPicker publicChat key={bot} bot={bot}/>}
      </div>
        {guide && <nav aria-label="岗位工作区" className="mx-auto flex max-w-4xl gap-1 px-4 pb-2">
          {([["chat","对话",MessageCircle],["files","共享文件",FolderOpen],["specs","规范接口",BookOpen]] as const).map(([id,label,Icon])=><button key={id} aria-pressed={panel===id} type="button" onClick={()=>setPanel(id)} className={"inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm "+(panel===id?"bg-muted font-medium":"text-muted-foreground hover:bg-muted")}><Icon size={15}/>{label}</button>)}
        </nav>}
      </header>
      {panel==="specs" && guide ? <div className="min-h-0 flex-1 overflow-y-auto"><BotSpecs url={url+"/specs"} manager={guide.canEdit}/></div> : panel==="files" && guide ? <div className="min-h-0 flex-1 overflow-y-auto"><BotSharedFiles url={url+"/files"} canEdit={guide.canEdit}/></div> : <>
      <div ref={viewport} onScroll={(event) => {
        const el = event.currentTarget;
        if (el.scrollTop < readingTop.current && el.scrollHeight - el.clientHeight - el.scrollTop > 2) {
          follow.current = false;
          setPaused(true);
        }
        readingTop.current = el.scrollTop;
      }} className="mx-auto min-h-0 w-full max-w-3xl flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-4 py-4">
        {reviewer && (
          <Button variant="outline" size="sm" onClick={() => setReview(!review)}>
            {review ? "关闭会话查阅" : "会话查阅"}
          </Button>
        )}
        {review && reviewer && <Review url={url} />}
        {more && all.length >= 60 && (
          <Button disabled={busy} onClick={() => void earlier()}>
            更早消息
          </Button>
        )}
        {all.length===0 && !review && guide && <section className="mx-auto flex max-w-md flex-col items-center gap-3 py-10 text-center sm:py-16">
          <BotAvatar color={guide.color} avatarSet={guide.avatarSet} identity={bot} size={48}/>
          <h3 className="text-lg font-semibold">和{name}开始对话</h3>
          <p className="text-sm leading-6 text-muted-foreground">{guide.description || "可以直接提问，也可以先查看这个岗位的共享资料。"}</p>
          <Button variant="outline" size="sm" onClick={()=>setPanel("files")}><FolderOpen size={15}/>查看共享文件</Button>
        </section>}
        <Messages turns={all} />
      </div>
      {paused && <Button size="sm" variant="outline" className="mx-auto mb-2" onClick={latest}>回到最新</Button>}
      <form
        className="mx-auto mb-3 flex w-[calc(100%-2rem)] max-w-3xl items-center gap-2 rounded-2xl border bg-muted/30 p-2 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Input
          className="min-w-0 flex-1 border-0 bg-transparent shadow-none"
          ref={composer}
          aria-label="私聊消息"
          placeholder={canSend ? "给 Bot 发消息" : "当前未获对话授权"}
          maxLength={8000}
          disabled={busy || !canSend}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setNonce(crypto.randomUUID());
          }}
        />
        <Button type="submit" disabled={busy || !canSend || !text.trim()}>
          发送
        </Button>
      </form></>}
      {error && <p role="status" className="mx-auto w-full max-w-3xl px-4 pb-2 text-sm">{error}</p>}
    </main>
  );
}
