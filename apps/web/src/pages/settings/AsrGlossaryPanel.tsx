import { useTimeout } from "@rakazo/chat-ui/hooks";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  SectionHeading,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Pencil, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { SettingsCard } from "../../components/settings/SettingsRows";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";

type Entry = { wrong_text: string; correct_text: string; kind: "misheard" | "pin" };
type Scope = "org" | "personal";
type Check = { count: number; issues: { line: number; message: string }[]; committed: boolean };
const names = [
  ...["炬灵", "焱盛", "光储充", "并网柜", "防逆流", "PCS", "EMS", "NexusOne"].map((wrongText) => ({
    wrongText,
    correctText: wrongText,
    kind: "pin" as const,
  })),
  { wrongText: "Nexus One", correctText: "NexusOne", kind: "replace" },
] as const;

export function EnterpriseVoice({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const queries = useSpaceQueries();
  const current = useQuery({
    ...queries.voice.status.queryOptions({ input: { scope: "org" } }),
    staleTime: 0,
  });
  const status = current.isError ? undefined : current.data;
  const local = status?.local === "verified" && status.transcribe;
  const external = status?.local === "external";
  return (
    <div className="min-w-0 space-y-5" data-testid="voice-settings">
      <SettingsCard className="space-y-3">
        <SectionHeading variant="heading">
          {external
            ? "企业语音：已选第三方服务"
            : local
              ? "企业内置语音听写：已自动启用"
              : "企业内置语音听写"}
        </SectionHeading>
        {local ? <p className="text-body-sm">本机私有服务，零外部出站 / 免配置</p> : null}
        <p role="status" className="text-body-sm text-muted-foreground">
          {current.isPending
            ? "正在检查听写服务…"
            : status?.transcribe
              ? "听写已就绪"
              : status?.local === "reachable"
                ? "服务可达，待验证调用。请联系管理员检查部署凭据"
                : "听写暂不可用，请重试"}{" "}
          · {status?.ready ? "朗读可用" : "朗读未启用"}
        </p>
        {local ? (
          <p className="text-body-sm text-muted-foreground">
            听写时随录音发送本机热词提示，识别后按词表纠错。当前引擎未确认声学加权。
          </p>
        ) : null}
        {!status?.transcribe ? (
          <Button variant="secondary" size="sm" onClick={() => void current.refetch()}>
            重新检查
          </Button>
        ) : null}
        {status?.canManage ? (
          <div className="space-y-3">
            <Button
              variant="ghost"
              size="sm"
              className="max-w-full whitespace-normal"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              高级：切换外部第三方语音提供商
              <ChevronDown />
            </Button>
            {open ? children : null}
          </div>
        ) : null}
      </SettingsCard>
      <AsrGlossaryPanel key={useQueryUserId()} />
    </div>
  );
}

export function AsrGlossaryPanel() {
  const queries = useSpaceQueries();
  const list = useQuery(queries.voice.glossaryList.queryOptions());
  const [text, setText] = useState("");
  const [sample, setSample] = useState("");
  useTimeout(() => setSample(text), text !== sample ? 260 : null, text);
  const preview = useQuery({
    ...queries.voice.glossaryPreview.queryOptions({ input: { text: sample } }),
    enabled: !!sample.trim(),
    gcTime: 0,
    retry: false,
  });
  const data = list.data;
  const id = useId();
  return (
    <section className="space-y-3">
      <SectionHeading variant="heading">企业热词与专名纠错词表</SectionHeading>
      <p className="text-body-sm text-muted-foreground">
        最多生效 1000 条。个人同名词优先，企业词条保留名额。
        {data?.inactive ? `另有 ${data.inactive} 条暂未生效。` : null}
      </p>
      {list.isError ? (
        <Button variant="secondary" onClick={() => void list.refetch()}>
          词表读取失败，重试
        </Button>
      ) : data ? (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Column scope="org" entries={data.org} editable={data.canManage} />
          <Column scope="personal" entries={data.personal} editable />
        </div>
      ) : (
        <p role="status">读取词表…</p>
      )}
      <SettingsCard className="space-y-3">
        <Field>
          <FieldLabel htmlFor={id}>测试纠错效果</FieldLabel>
          <Input
            id={id}
            value={text}
            maxLength={4000}
            placeholder="输入测试句，例如“巨灵接入并网柜”"
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
        <div aria-live="polite" className="break-words text-body-sm">
          {text.trim() ? (
            text !== sample || preview.isFetching ? (
              "预览中…"
            ) : preview.isError ? (
              "预览失败，请重试"
            ) : preview.data ? (
              <>
                <p>{preview.data.text}</p>
                <p className="mt-1 text-muted-foreground">
                  {preview.data.replacements.map((hit) => hit.from + " → " + hit.to).join("、") ||
                    "没有需要纠正的词"}
                </p>
              </>
            ) : null
          ) : (
            "仅应用词表规则，不调用语音识别。"
          )}
        </div>
      </SettingsCard>
    </section>
  );
}

type Edit =
  | { mode: "save"; entry: Entry; previous?: Entry }
  | { mode: "delete"; previous: Entry }
  | { mode: "import"; content: string; commit: boolean };
function Column({
  scope,
  entries,
  editable,
}: {
  scope: Scope;
  entries: Entry[];
  editable: boolean;
}) {
  const org = scope === "org";
  const [draft, setDraft] = useState<Edit | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const queries = useSpaceQueries();
  const id = useId();
  const save = useSave({
    save: async (input: Edit, rpc) => {
      if (input.mode === "import")
        return rpc.voice.glossaryImport({ scope, content: input.content, commit: input.commit });
      if (input.mode === "delete")
        await rpc.voice.glossaryDelete({ scope, previous: input.previous });
      else await rpc.voice.glossaryUpsert({ scope, entry: input.entry, previous: input.previous });
      return null;
    },
    stale: (input) =>
      input.mode === "import" && !input.commit
        ? []
        : [queries.voice.glossaryList.key(), queries.voice.glossaryPreview.key()],
    failed: "未保存，请检查词条后重试",
    onSaved: (result, input) => {
      if (result && !result.committed) {
        setCheck(result);
        setDraft(input);
        return;
      }
      if (result) toast.success(`已导入 ${result.count} 条`);
      setDraft(null);
      setCheck(null);
    },
  });
  const previous = draft && draft.mode !== "import" ? draft.previous : undefined;
  const remaining = names.filter(
    ({ wrongText }) => !entries.some((e) => e.wrong_text.toLowerCase() === wrongText.toLowerCase()),
  );
  // A single field imports a pin. Two fields import a misheard spelling and its replacement.
  const recommendations = (separator: string) =>
    remaining.map(({ wrongText, correctText, kind }) =>
      kind === "replace" ? wrongText + separator + correctText : wrongText,
    );
  return (
    <SettingsCard className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading variant="heading">
          {org ? "企业词表" : "个人补充词表"} · {entries.length}
        </SectionHeading>
        <span className="text-label text-muted-foreground">
          {org ? "全员生效" : "仅自己生效"}
          {org && !editable && <span className="ms-2 rounded-md bg-muted px-2 py-1">只读</span>}
        </span>
      </div>
      {editable && !draft ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              setDraft({
                mode: "save",
                entry: { wrong_text: "", correct_text: "", kind: "misheard" },
              })
            }
          >
            <Plus />
            新增
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDraft({ mode: "import", content: "", commit: false })}
          >
            批量导入
          </Button>
        </div>
      ) : null}
      {draft ? (
        <FieldGroup>
          {draft.mode === "import" ? (
            <>
              <Field>
                <FieldLabel htmlFor={id}>每行一词，或用逗号、制表符分隔</FieldLabel>
                <Textarea
                  id={id}
                  disabled={save.pending}
                  maxLength={340000}
                  placeholder={"炬灵\n燕盛,焱盛,misheard\nPCS,PCS,pin"}
                  value={draft.content}
                  onChange={(e) => {
                    setCheck(null);
                    setDraft({ ...draft, content: e.target.value, commit: false });
                  }}
                />
              </Field>
              {check ? (
                <div role="status" className="max-h-36 overflow-y-auto text-body-sm">
                  {check.issues.length
                    ? check.issues.map((item) => (
                        <p key={item.line}>
                          第 {item.line} 行 · {item.message}
                        </p>
                      ))
                    : `检查通过，待导入 ${check.count} 条`}
                </div>
              ) : null}
              <Button
                disabled={save.pending || !draft.content.trim()}
                onClick={() => save.run({ ...draft, commit: !!check && !check.issues.length })}
              >
                {check && !check.issues.length ? "确认导入" : "预检词条"}
              </Button>
            </>
          ) : draft.mode === "save" ? (
            <>
              <Field>
                <FieldLabel htmlFor={id}>误写或保护词</FieldLabel>
                <Input
                  id={id}
                  disabled={save.pending}
                  value={draft.entry.wrong_text}
                  onChange={(e) =>
                    setDraft({ ...draft, entry: { ...draft.entry, wrong_text: e.target.value } })
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={id + "-to"}>正写（留空保护原词）</FieldLabel>
                <Input
                  id={id + "-to"}
                  disabled={save.pending}
                  value={draft.entry.correct_text}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      entry: { ...draft.entry, kind: "misheard", correct_text: e.target.value },
                    })
                  }
                />
              </Field>
              <Button
                disabled={save.pending || !draft.entry.wrong_text.trim()}
                onClick={() => {
                  const { wrong_text, correct_text, kind } = draft.entry;
                  save.run({
                    ...draft,
                    entry: {
                      wrong_text,
                      correct_text: correct_text || wrong_text,
                      kind: !correct_text || correct_text === wrong_text ? "pin" : kind,
                    },
                  });
                }}
              >
                保存词条
              </Button>
              {previous ? (
                <Button
                  variant="ghost"
                  disabled={save.pending}
                  onClick={() => setDraft({ mode: "delete", previous })}
                >
                  删除
                </Button>
              ) : null}
            </>
          ) : (
            <Button variant="destructive" disabled={save.pending} onClick={() => save.run(draft)}>
              确认删除词条
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={save.pending}
            onClick={() => {
              setDraft(null);
              setCheck(null);
            }}
          >
            取消
          </Button>
        </FieldGroup>
      ) : null}
      {!draft ? (
        <div className="max-h-60 space-y-1 overflow-y-auto">
          {entries.length ? (
            entries.map((entry) => (
              <div
                key={entry.wrong_text}
                className="flex items-center justify-between gap-2 text-body-sm"
              >
                <span className="min-w-0 break-all">
                  {entry.wrong_text}
                  {entry.wrong_text === entry.correct_text ? " · 保护" : " → " + entry.correct_text}
                </span>
                {editable ? (
                  <Button
                    aria-label={"编辑 " + entry.wrong_text}
                    variant="ghost"
                    size="icon"
                    onClick={() => setDraft({ mode: "save", entry, previous: entry })}
                  >
                    <Pencil />
                  </Button>
                ) : null}
              </div>
            ))
          ) : (
            <p className="text-body-sm text-muted-foreground">尚无词条</p>
          )}
        </div>
      ) : null}
      {org && editable && !draft && remaining.length ? (
        <>
          <Button
            variant="secondary"
            className="max-w-full whitespace-normal"
            size="sm"
            disabled={save.pending}
            onClick={() =>
              save.run({ mode: "import", content: recommendations("\t").join("\n"), commit: true })
            }
          >
            一键导入推荐企业专名
          </Button>
          <p className="break-words text-label text-muted-foreground">
            {recommendations(" → ").join("、")}
          </p>
        </>
      ) : null}
    </SettingsCard>
  );
}
