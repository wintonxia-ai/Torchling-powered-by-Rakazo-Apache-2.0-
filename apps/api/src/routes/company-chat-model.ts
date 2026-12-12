import type { Pool } from "@rakazo/db";
export async function chatModel(tx:Pick<Pool,"query">,org:string,uid:string,space:string,bot:string,choice?:string|null) {
  const access=await tx.query(`SELECT b.id FROM public.bots b LEFT JOIN torchling_governance.public_bot_catalog pub ON pub.bot=b.id AND pub.org=$1
    JOIN torchling_governance.visible_workspaces($1,$2) v ON v.id=coalesce(pub.catalog,b."spaceId")
    JOIN public.spaces s ON s.id=b."spaceId" LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id
    LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=$1 AND w.result_id=b.id AND w.state='approved'
    WHERE b.id=$3 AND s."organizationId"=$1
      AND (v.id=$4 OR (pub.bot IS NOT NULL AND EXISTS (
        SELECT 1 FROM torchling_governance.personal_workspaces home
        WHERE home.org=$1 AND home.uid=$2 AND home.space=$4
      )))
      AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      AND (p.recipients IS NULL OR $2=ANY(p.recipients) OR w.applicant=$2) FOR SHARE OF b,s`,[org,uid,bot,space]);
  if(!access.rowCount)return null;
  const {rows:models}=await tx.query(`SELECT id,label,provider,"modelId" FROM torchling_governance.available_router_models
    WHERE "organizationId"=$1 ORDER BY label,id FOR SHARE`,[org]);
  if(choice!==undefined){
    if(choice!==null && !models.some(m=>m.id===choice))return null;
    if(choice===null)await tx.query("DELETE FROM torchling_governance.chat_model_choice WHERE org=$1 AND uid=$2 AND bot=$3",[org,uid,bot]);
    else await tx.query(`INSERT INTO torchling_governance.chat_model_choice(org,uid,bot,connection) VALUES($1,$2,$3,$4)
      ON CONFLICT(org,uid,bot) DO UPDATE SET connection=excluded.connection`,[org,uid,bot,choice]);
  }
  const selected=await tx.query("SELECT connection FROM torchling_governance.chat_model_choice WHERE org=$1 AND uid=$2 AND bot=$3",[org,uid,bot]);
  return {models,selected:selected.rows[0]?.connection??null};
}
