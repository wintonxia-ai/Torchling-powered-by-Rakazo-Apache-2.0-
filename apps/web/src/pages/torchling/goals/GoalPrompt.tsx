import { Button } from "@rakazo/ui-web";
import { Link, useSearchParams } from "react-router-dom";
import { displayCode, displayText } from "../connected/wave5/schedule-work-api";
import { useGoals } from "./client";

type Props = { botId: string; insert: (text: string) => void };
export function GoalPrompt(props: Props) {
  const [params] = useSearchParams();
  const id = params.get("goalId");
  return id ? <Prompt {...props} id={id} /> : null;
}
function Prompt({ botId, id, insert }: Props & { id: string }) {
  const { list, detail, space } = useGoals(id);
  const goal = detail.data;
  if (
    list.isError ||
    detail.isError ||
    !goal ||
    goal.botId !== botId ||
    goal.status !== "active" ||
    !list.data?.bots.some((b) => b.id === botId)
  )
    return null;
  const text = [
    displayCode(goal.goalNo),
    goal.title,
    goal.vision,
    goal.metric,
    goal.notes[0]?.body,
    goal.latest,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div className="flex w-full items-center gap-3 border-b bg-muted/50 px-4 py-2 text-body-sm">
      <Link
        className="min-w-0 flex-1 truncate hover:underline"
        to={`/w/tasks/goals?${new URLSearchParams({ spaceId: space, goalId: id })}`}
      >
        {displayCode(goal.goalNo)} {displayText(goal.title)}
        <span className="ms-3 text-muted-foreground">
          任务已验收 {goal.completed}/{goal.total}
        </span>
      </Link>
      <Button size="sm" variant="outline" onClick={() => insert(text)}>
        带入目标草稿
      </Button>
    </div>
  );
}
