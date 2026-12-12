import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import path from "node:path";
const here=path.dirname(fileURLToPath(import.meta.url));
const {Client}=createRequire(new URL("../../packages/db/package.json",import.meta.url))("pg");
const url=new URL(process.env.DATABASE_URL||"about:blank");
if(process.env.TORCHLING_ISOLATED_DRAFTS!=="1"||!["postgresql:","postgres:"].includes(url.protocol)||!["127.0.0.1","[::1]"].includes(url.hostname)||url.search)
 throw Error("请指定回环地址上的炬灵独立开发库，并启用隔离开发配置。");
const client=new Client({connectionString:url.href});
try{
 await client.connect();
 const {rows:[db]}=await client.query("SELECT inet_server_addr()::text AS addr,to_regclass('torchling_governance.personal_workspaces') IS NOT NULL AS ready");
 if(!["127.0.0.1/32","::1/128"].includes(db.addr)||!db.ready)throw Error("缺少本地企业工作台基础结构");
 await client.query("SELECT pg_advisory_lock(hashtext('torchling.phase-one.local-schema'))");
 for(const file of ["migrations/013-appointment-admin-session","private-positions","workflow-drafts","workflow-routines","skill-case-runs","business-sync","engineering-requests","workflow-engineering","bot-debug","personal-skill-training"]){
   await client.query(await readFile(path.join(here,file+".sql"),"utf8"));
   console.log(file+" · 已应用");
 }
}finally{await client.end();}
