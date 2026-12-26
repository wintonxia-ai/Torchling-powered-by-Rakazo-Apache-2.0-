import { Button, Input } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import { dictation, enterpriseDictation } from "../../lib/calls/dictation";
import type { VisualDraftScope } from "./visual-draft-store";
import { useVisualDraft, visualDraftStore } from "./visual-draft-store";

export type VisualGroupNotesProps = {
  scope: VisualDraftScope;
  composerText?: string;
};

export function VisualGroupNotes({ scope, composerText = "" }: VisualGroupNotesProps) {
  const draft = useVisualDraft(scope);
  const [recordingGroupId, setRecordingGroupId] = useState<string | null>(null);
  const recordingRef = useRef<string | null>(null);
  const groups = draft.sketchGroups.filter((group) =>
    group.strokes.some((stroke) => stroke.length > 0),
  );

  useEffect(() => {
    return dictation.subscribe((snapshot) => {
      if (snapshot.status === "idle") {
        recordingRef.current = null;
        setRecordingGroupId(null);
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      if (recordingRef.current) dictation.stop("cancel");
    };
  }, []);

  const toggleRecord = (groupId: string) => {
    if (recordingRef.current === groupId) {
      dictation.submitHold();
      return;
    }
    if (recordingRef.current) dictation.submitHold();
    recordingRef.current = groupId;
    setRecordingGroupId(groupId);
    void dictation.listen({
      mode: "hold",
      enterprise: enterpriseDictation(),
      transcribe: true,
      onFinal: (text) => visualDraftStore.setGroupNote(scope, groupId, text),
    });
  };

  if (groups.length === 0) return null;
  if (groups.length === 1) {
    const only = groups[0]!;
    const bound = only.note?.trim() || composerText.trim();
    return (
      <p className="text-body-sm text-muted-foreground" data-testid="visual-single-group-note">
        {bound ? `本组说明将使用对话栏文案：${bound}` : "仅一组标注时，说明自动使用左侧对话栏文案"}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-testid="visual-group-notes">
      {groups.map((group, index) => {
        const recording = recordingGroupId === group.id;
        return (
          <div key={group.id} className="flex items-center gap-2">
            <span className="shrink-0 text-label text-muted-foreground">{`第 ${index + 1} 组`}</span>
            <Input
              value={group.note ?? ""}
              aria-label={`第 ${index + 1} 组短注`}
              placeholder="一句话说明这处怎么改"
              onChange={(event) =>
                visualDraftStore.setGroupNote(scope, group.id, event.target.value)
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
            <Button
              type="button"
              variant={recording ? "secondary" : "outline"}
              size="icon-sm"
              aria-pressed={recording}
              aria-label={
                recording ? `停止第 ${index + 1} 组录音` : `语音填写第 ${index + 1} 组短注`
              }
              data-testid={`visual-note-mic-${group.id}`}
              onClick={() => toggleRecord(group.id)}
            >
              {recording ? "停" : "🎤"}
            </Button>
          </div>
        );
      })}
    </div>
  );
}
