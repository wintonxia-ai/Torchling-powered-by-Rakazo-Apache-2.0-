import { Button, Field, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useState } from "react";

type Item = { id: string; name: string };
export type Post = Item & {
  applicant: string;
  owner: string;
  revision: number;
  selected: boolean;
  inactive?: "retired" | "suspended" | null;
  instructions: string;
  brief: string;
  skills: string;
  recipients: string[] | null;
  people: number;
  turns: number;
  failed: number;
  latest: string | null;
};
export function choices(items: Item[]) {
  return items.map((i) => ({ value: i.id, label: i.name }));
}
export function Recipients({
  people,
  ids,
  change,
}: {
  people: Item[];
  ids: string[];
  change: (v: string[]) => void;
}) {
  return (
    <fieldset>
      <legend>指定同事</legend>
      {people.map((p) => (
        <label key={p.id} className="mr-4 inline-flex items-center gap-2 py-1">
          <input
            type="checkbox"
            checked={ids.includes(p.id)}
            onChange={(e) =>
              change(e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))
            }
          />
          {p.name}
        </label>
      ))}
    </fieldset>
  );
}
export function PostEditor({
  post,
  people,
  busy,
  send,
}: {
  post: Post;
  people: Item[];
  busy: boolean;
  send: (body: Record<string, unknown>) => Promise<boolean | undefined>;
}) {
  const [persona, setPersona] = useState(post.instructions),
    [skills, setSkills] = useState(post.skills),
    [brief, setBrief] = useState(post.brief);
  const [recipient, setRecipient] = useState("");
  const [pushNonce, setPushNonce] = useState(() => crypto.randomUUID());
  const [limited, setLimited] = useState(post.recipients !== null),
    [ids, setIds] = useState(post.recipients ?? []);
  return (
    <details className="mt-3">
      <summary className="cursor-pointer">管理岗位</summary>
      <div className="space-y-4 pt-3">
        {[
          { label: "人设与职责", value: persona, set: setPersona, max: 32000 },
          { label: "岗位技能与执行步骤", value: skills, set: setSkills, max: 8000 },
          { label: "指定传递的信息", value: brief, set: setBrief, max: 8000 },
        ].map((f) => (
          <label key={f.label} className="block">
            {f.label}
            <textarea
              className="mt-1 block w-full rounded-xl border border-input bg-background p-3 focus-visible:outline-tone-jade"
              value={f.value}
              maxLength={f.max}
              rows={3}
              onChange={(e) => f.set(e.target.value)}
            />
          </label>
        ))}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={limited} onChange={(e) => setLimited(e.target.checked)} />
          仅允许指定同事与此 Bot 对话
        </label>
        {limited && <Recipients people={people} ids={ids} change={setIds} />}
        <Button
          disabled={busy}
          onClick={() =>
            void send({
              action: "configure",
              bot: post.id,
              revision: post.revision,
              instructions: persona,
              skills,
              brief,
              recipients: limited ? ids : null,
            })
          }
        >
          保存岗位配置
        </Button>
        {post.brief?.trim() && (
          <Field>
            <FieldLabel htmlFor={`push-${post.id}`}>推送已保存的岗位信息</FieldLabel>
            <OptionSelect
              id={`push-${post.id}`}
              value={recipient || null}
              placeholder="选择接收成员"
              options={choices(
                people.filter(
                  (person) => post.recipients == null || post.recipients.includes(person.id),
                ),
              )}
              onValueChange={(id) => {
                setRecipient(id);
                setPushNonce(crypto.randomUUID());
              }}
            />
            <Button
              variant="outline"
              disabled={busy || !recipient || brief !== post.brief}
              onClick={async () => {
                if (
                  await send({
                    action: "pushMainBot",
                    bot: post.id,
                    recipient,
                    nonce: pushNonce,
                    revision: post.revision,
                  })
                ) {
                  setRecipient("");
                  setPushNonce(crypto.randomUUID());
                }
              }}
            >
              推送至主 Bot
            </Button>
          </Field>
        )}
      </div>
    </details>
  );
}
