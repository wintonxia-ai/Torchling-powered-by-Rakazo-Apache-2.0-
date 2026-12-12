import {directBoundaryOrder,engineeringCommand,queueEngineering} from "./engineering-dispatch.js";
import { setTimeout as delay } from "node:timers/promises";
import { builtinAgentTools, resolveOrganizationModelKey, routerSettings, runTorchlingTurn } from "@rakazo/adapters";
import { boundTorchSkills, readTorchRoleSkill, recordUsage, type PrismaClient } from "@rakazo/db";
import type { AgentRunModel, AgentRuntimeEvent, SecretStore, AgentRuntime } from "@rakazo/adapter-kit";
import type { Pool } from "@rakazo/db";

export async function runPrivateChats(
  pool: Pool,
  runtime: AgentRuntime,
  deps: {prisma:PrismaClient;secretStore:SecretStore},
  signal: AbortSignal,
  onError: () => void,
) {
  while (!signal.aborted) {
    let worked = false;
    try {
      const tx = await pool.connect();
      try {
        await tx.query("BEGIN");
        // Skip another worker's turn, while keeping turns in each conversation strictly ordered.
        const row = (
          await tx.query(`SELECT t.seq,t.conversation,t.prompt,t.model_connection,d.bot,d.member_id,d.org FROM torchling_governance.bot_dm_turn t
      JOIN torchling_governance.bot_dm d ON d.id=t.conversation WHERE t.state='pending' AND NOT EXISTS
      (SELECT 1 FROM torchling_governance.bot_dm_turn earlier WHERE earlier.conversation=t.conversation AND earlier.seq<t.seq AND earlier.state='pending')
      ORDER BY t.seq LIMIT 1 FOR UPDATE OF t SKIP LOCKED`)
        ).rows[0];
        if (row) {
          worked = true;
          let answer: string | null = null;
          const admission = `SELECT concat_ws(E'\\n\\n', b.instructions,
          CASE WHEN p.brief<>'' THEN '负责人指定传递的信息：'||p.brief END,
          CASE WHEN p.skills<>'' THEN '岗位技能与执行步骤：'||p.skills END) AS instructions,s.id AS space FROM torchling_governance.public_bot_catalog c JOIN public.spaces s ON s.id=c.space
       JOIN public.bots b ON b.id=c.bot AND b."spaceId"=s.id JOIN public.computers pc ON pc.id=b."computerId"
       JOIN public.member m ON m."organizationId"=c.org JOIN public."user" u ON u.id=m."userId"
       LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id
       LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org AND w.result_id=b.id AND w.state='approved'
       WHERE (p.recipients IS NULL OR u.id=ANY(p.recipients) OR w.applicant=u.id) AND c.org=$1 AND b.id=$2 AND u.id=$3 AND m.role IN ('owner','admin','member') AND b."archivedAt" IS NULL
       AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
       AND pc.scope='dedicated' AND pc."scopeKey"='bot:'||b.id AND pc."spaceId"=s.id`;
          const args = [row.org, row.bot, row.member_id],
            bot = (await tx.query(admission, args)).rows[0];
          if(bot && row.prompt.trim()===engineeringCommand){
            answer=await queueEngineering(tx,row);
          }else if (bot) {
            answer = await directBoundaryOrder(tx,row,bot.space,row.prompt);
          }
          if (bot && answer === null) {
            const previous = (
              await tx.query(
                `SELECT prompt,answer FROM (SELECT seq,prompt,answer FROM torchling_governance.bot_dm_turn
         WHERE conversation=$1 AND seq<$2 AND state='done' ORDER BY seq DESC LIMIT 24) h ORDER BY seq`,
                [row.conversation, row.seq],
              )
            ).rows;
            const history = previous.flatMap((turn) => [
              { role: "user" as const, content: turn.prompt },
              { role: "assistant" as const, content: turn.answer },
            ]);
            const stop = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
            let text = "";
            try {
              let model:AgentRunModel={provider:"scripted",id:"scripted"};
              const selectedConnection = row.model_connection ?? (await routerSettings(deps.prisma,row.org)).base;
              if(!selectedConnection && !runtime.describe().capabilities.scripted) throw Error("请管理员配置企业路由基础模型");
              if(selectedConnection){
                const connection=(await tx.query('SELECT provider,"modelId" FROM torchling_governance.available_router_models WHERE id=$1 AND "organizationId"=$2',[selectedConnection,row.org])).rows[0];
                if(!connection)throw Error("企业模型已停用");
                const material=await resolveOrganizationModelKey(deps,{userId:row.member_id,spaceId:bot.space,botId:row.bot},
                  "organization:"+selectedConnection,connection.provider,connection.modelId);
                model={provider:connection.provider,id:connection.modelId,apiKey:material.apiKey,baseUrl:material.baseUrl,
                  headers:material.headers,apiProtocol:material.apiProtocol,acceptsImages:material.acceptsImages,
                  allowPrivateEndpoint:material.allowPrivateEndpoint,connectionId:material.connectionId};
              }
              const runId=row.conversation+":"+row.seq;
              const turn = {id:runId,taskId:runId,userId:row.member_id,spaceId:bot.space,botId:row.bot};
              const bindings = await boundTorchSkills(deps.prisma, turn);
              const eligible = new Set(bindings.map(s => "torchling-role-" + s.item.slug));
              const instructions = bot.instructions ?? "";
              const tools = eligible.size ? builtinAgentTools.filter(t => t.name === "skill_read") : [];

              let measured=false, sequence=0;
              async function account(event:Extract<AgentRuntimeEvent,{type:"usage"}>){
                await recordUsage(deps.prisma,{...event,callId:event.callId??runId+":"+(++sequence)},{
                  spaceId:bot.space,userId:row.member_id,botId:row.bot,runId});
                measured=true;
              }
              for await (const event of runTorchlingTurn({...deps,runtime}, {...turn,directModel:!!row.model_connection,allowHandoff:true,publicConversation:row.conversation,messageRef:String(row.seq)},
                {
                  runId: row.conversation + ":" + row.seq,
                  threadId: row.conversation,
                  botId: row.bot,
                  prompt: row.prompt,
                  instructions,
                  history,
                  tools,
                  executeTool: async (name,args) => {
                    if (name !== "skill_read" || typeof args.name !== "string" || !eligible.has(args.name))
                      return {error:"此会话未提供该技能"};
                    const result = await readTorchRoleSkill(deps.prisma,turn,{
                      name:args.name,file:typeof args.file === "string" ? args.file : undefined,
                    });
                    return result ?? {error:"岗位技能已停用或任职已结束"};
                  },
                  model, onUsage:account,
                },
                row.prompt, { signal: stop },
              )) {
                if (
                  stop.aborted ||
                  (event.type === "tool" && !(eligible.size && event.name === "skill_read")) ||
                  event.type === "ask" ||
                  event.type === "takeover"
                )
                  break;
                if(event.type==="usage" && !event.accounted)await account(event);
                if (event.type === "text") text += event.text;
                if (event.type === "done") {
                  if(!measured)await account({type:"usage",provider:model.provider,model:model.id,callId:runId+":unmeasured",inputTokens:null,outputTokens:null});
                  answer = event.text || text || null;
                  break;
                }
              }
            } catch {
              answer = null;
            }
          }
          if (signal.aborted) {
            await tx.query("ROLLBACK");
            return;
          }
          if (answer && !(await tx.query(admission + " FOR SHARE OF b,s,pc,m,u", args)).rowCount)
            answer = null;
          await tx.query(
            "UPDATE torchling_governance.bot_dm_turn SET state=$2,answer=$3 WHERE seq=$1",
            [row.seq, answer ? "done" : "failed", answer],
          );
        }
        await tx.query("COMMIT");
      } catch (error) {
        await tx.query("ROLLBACK");
        throw error;
      } finally {
        tx.release();
      }
    } catch {
      if (!signal.aborted) onError();
    }
    if (!worked) await delay(800, undefined, { signal }).catch(() => {});
  }
}
