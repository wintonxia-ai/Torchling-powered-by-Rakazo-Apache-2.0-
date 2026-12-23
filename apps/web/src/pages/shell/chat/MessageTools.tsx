import { Button, toast } from "@rakazo/ui-web";
import { Copy, Mic, Reply, Square, Volume2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { getSnapshot, useCallSession } from "../../../lib/calls/call-session";
import type { DictationSnapshot } from "../../../lib/calls/dictation";
import { dictation, webSpeechAvailable } from "../../../lib/calls/dictation";
import { useSpaceRpc } from "../../../lib/query/space-rpc";

export type ReplyTarget = { id: string; body: string; answer?: boolean };
export function ReplyPreview({ body, cancel }: { body?: string | null; cancel?: () => void }) {
  return (
    <div className="flex min-w-0 max-w-full items-center gap-1 rounded-lg border-s-2 border-tone-jade bg-muted px-2 py-1 text-label text-muted-foreground">
      <Reply className="size-3 shrink-0" />
      <span className="truncate">{body || "原消息已撤回或不可读"}</span>
      {cancel && (
        <Button type="button" variant="ghost" size="icon-xs" aria-label="取消引用" onClick={cancel}>
          <X />
        </Button>
      )}
    </div>
  );
}

let stopSpeech: (() => void) | undefined;
export function MessageTools({
  target,
  reply,
  children,
}: {
  target: ReplyTarget;
  reply?: (target: ReplyTarget) => void;
  children?: ReactNode;
}) {
  const [reading, setReading] = useState(false);
  const active = useRef<(() => void) | null>(null);
  useEffect(() => () => active.current?.(), [target.body]);
  function read() {
    if (active.current) {
      active.current();
      return;
    }
    if (getSnapshot() || dictation.state.status !== "idle") {
      toast.info("请先结束通话或听写");
      return;
    }
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      toast.info("当前浏览器不支持朗读，请安装系统语音或换用 Edge");
      return;
    }
    stopSpeech?.();
    const synth = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(target.body);
    utterance.lang = "zh-CN";
    const finish = () => {
      if (active.current !== stop) return;
      stopSpeech = undefined;
      active.current = null;
      setReading(false);
    };
    const stop = () => {
      finish();
      synth.cancel();
    };
    active.current = stopSpeech = stop;
    setReading(true);
    utterance.onend = finish;
    utterance.onerror = () => {
      if (active.current === stop) {
        finish();
        toast.error("朗读失败，请检查系统语音设置");
      }
    };
    try {
      synth.speak(utterance);
    } catch (error) {
      finish();
      console.warn("Speech synthesis unavailable", error);
      toast.error("无法启动朗读，请检查系统语音设置");
    }
  }
  return (
    <div
      className={
        "flex flex-wrap items-center gap-1 focus-within:opacity-100 group-hover/tools:opacity-100 " +
        (reading ? "" : "[@media(hover:hover)_and_(pointer:fine)]:opacity-0")
      }
    >
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label="复制正文"
        title="复制正文"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(target.body);
            toast.success("已复制正文");
          } catch (error) {
            console.warn("Clipboard unavailable", error);
            toast.error("无法复制，请允许浏览器访问剪贴板");
          }
        }}
      >
        <Copy />
      </Button>
      {reply && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="引用回复"
          title="引用回复"
          onClick={() => reply(target)}
        >
          <Reply />
        </Button>
      )}
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={reading ? "停止朗读" : "朗读"}
        title={reading ? "停止朗读" : "朗读"}
        onClick={read}
      >
        {reading ? <Square /> : <Volume2 />}
      </Button>
      {children}
    </div>
  );
}

export function Dictate({
  insert,
  disabled = false,
}: {
  insert: (text: string) => void;
  disabled?: boolean;
}) {
  const rpc = useSpaceRpc();
  const call = useCallSession();
  const [state, setState] = useState<DictationSnapshot | null>(null);
  const [hint, setHint] = useState("");
  const current = useRef<{ cancel: () => void } | null>(null);
  const put = useRef(insert);
  put.current = insert;
  useEffect(() => () => current.current?.cancel(), []);
  useEffect(() => {
    if (call || disabled) {
      current.current?.cancel();
      setState(null);
    }
  }, [call, disabled]);
  async function start() {
    if (current.current || disabled) return;
    if (getSnapshot() || dictation.state.status !== "idle") {
      setHint("请先结束通话或其他听写");
      return;
    }
    stopSpeech?.();
    let listening = false;
    let unsubscribe = () => {};
    const session = {
      cancel: () => {
        current.current = null;
        unsubscribe();
        if (listening) dictation.stop("cancel");
      },
    };
    current.current = session;
    setHint("");
    setState({ status: "idle", transcript: "" });
    try {
      const status = await rpc.voice.status();
      if (current.current !== session) return;
      const cloud = Boolean(status.transcribe);
      if (!cloud && (status.enterprise || dictation.enterprise)) {
        setHint("企业听写暂不可用，请重试");
        session.cancel();
        setState(null);
        return;
      }
      if (!cloud && !webSpeechAvailable()) {
        setHint("请在企业语音设置中连接支持听写的服务，或使用支持语音识别的浏览器");
        session.cancel();
        setState(null);
        return;
      }
      if (getSnapshot() || dictation.state.status !== "idle") {
        session.cancel();
        setState(null);
        setHint("请先结束其他语音操作");
        return;
      }
      setHint(cloud ? "企业语音听写中" : "浏览器听写中");
      unsubscribe = dictation.subscribe((next) => {
        if (!listening || current.current !== session) return;
        if (next.status === "idle") {
          unsubscribe();
          listening = false;
          setState(null);
          setHint(
            next.error ? "听写失败，请检查麦克风权限、网络或企业语音配置" : "未识别到语音，请重试",
          );
          queueMicrotask(() => {
            if (current.current === session) current.current = null;
          });
        } else setState(next);
      });
      listening = true;
      // Enterprise routing is independent of language detection.
      await dictation.listen({
        mode: "hold",
        transcribe: cloud,
        enterprise: status.enterprise,
        autoLanguage: cloud && !status.enterprise,
        onFinal: (text) => {
          if (current.current === session) {
            put.current(text);
            setHint("");
            current.current = null;
          }
        },
      });
    } catch (error) {
      if (current.current !== session) return;
      console.warn("Dictation unavailable", error);
      session.cancel();
      setState(null);
      setHint("无法启动听写，请检查麦克风权限和企业语音设置");
    }
  }
  const label =
    state?.status === "listening"
      ? "完成听写"
      : state?.status === "transcribing"
        ? "正在转写"
        : state
          ? "正在连接"
          : "语音听写";
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        title={label}
        disabled={disabled || Boolean(call) || Boolean(state && state.status !== "listening")}
        onClick={() => (state ? dictation.submitHold() : void start())}
      >
        {state ? <Square /> : <Mic />}
      </Button>
      {state && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="取消听写"
          onClick={() => {
            current.current?.cancel();
            setHint("");
            setState(null);
          }}
        >
          <X />
        </Button>
      )}
      {(hint || state) && (
        <span role="status" className="max-w-52 text-label text-muted-foreground">
          {state?.transcript || (state && state.status !== "listening" ? label : hint)}
        </span>
      )}
    </div>
  );
}
