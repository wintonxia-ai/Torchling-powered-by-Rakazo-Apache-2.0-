import { createRequire } from "node:module";
import type { Pool } from "@rakazo/db";
import { expect, it } from "vitest";
import { accountUsage } from "./company-account-usage.js";

const db = createRequire(createRequire(import.meta.url).resolve("@rakazo/db"));
const dev = createRequire(createRequire(db.resolve("prisma/package.json")).resolve("@prisma/dev"));
const {
  PGlite,
}: {
  PGlite: new () => Pick<Pool, "query"> & {
    exec(sql: string): Promise<unknown>;
    close(): Promise<void>;
  };
} = dev("@electric-sql/pglite");

const usageSchema = `CREATE SCHEMA torchling_governance;
 CREATE TABLE torchling_governance.model_cny_rate(org text,provider text,model text,input numeric,output numeric,cache_read numeric,cache_write numeric,starts_at timestamptz,ends_at timestamptz);
 CREATE TABLE torchling_governance.usage_record_org(org text,usage_id text);
 CREATE TABLE usage_records(id text,"userId" text,model text,provider text,"createdAt" timestamp,currency text,"costUsd" float8,
 "totalTokens" int,"inputTokens" int,"outputTokens" int,"cacheReadTokens" int,"cacheWriteTokens" int,"pricingSnapshot" jsonb,billing text,"cacheWrite1hTokens" int,"reasoningTokens" int,"operationKind" text DEFAULT 'answer');`;

it("prices direct private chat calls with organization or deployment billing and leaves unknown history unpriced", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`${usageSchema}
 INSERT INTO usage_records(id,"userId",provider,model,"createdAt","inputTokens","outputTokens",billing)
 SELECT uid,uid,'deepseek','deepseek-chat','2026-12-20 02:00',1000,200,billing
 FROM (VALUES ('default','organization'),('fallback','deployment'),('history',NULL)) calls(uid,billing);
 INSERT INTO torchling_governance.usage_record_org SELECT 'org',id FROM usage_records;`);
    const { rows } = await accountUsage(pg, "org", null);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.unpriced).toBe(row.uid === "history" ? 1 : 0);
      expect(Number(row.cny)).toBe(row.uid === "history" ? 0 : 0.0018);
    }
  } finally {
    await pg.close();
  }
}, 30000);

it("restricts Flash aliases to direct channels with cache hits, peak rates and override precedence", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`${usageSchema}
 INSERT INTO usage_records
 SELECT p||m,p,m,p,'2026-12-20 02:00',NULL,NULL,3000000,1000000,1000000,1000000,0,NULL,'organization'
 FROM unnest(ARRAY['deepseek','openai-compatible','other']) p CROSS JOIN unnest(ARRAY['deepseek-chat','deepseek-reasoner']) m;
 INSERT INTO torchling_governance.usage_record_org SELECT 'org',id FROM usage_records;`);
    const rows = async () => (await accountUsage(pg, "org", null)).rows;
    const off = await rows();
    expect(off).toHaveLength(6);
    for (const r of off) {
      expect(Number(r.cny)).toBe(r.uid !== "deepseek" ? 0 : 5.02);
      expect(r.unpriced).toBe(r.uid !== "deepseek" ? 1 : 0);
    }
    await pg.exec(`UPDATE usage_records SET "createdAt"='2026-12-21 02:00';
 INSERT INTO torchling_governance.model_cny_rate VALUES ('org','deepseek','deepseek-chat',3,2,1,0,'2026-12-01','2027-01-01');
 UPDATE usage_records SET "pricingSnapshot"='{"costCny":7}' WHERE model='deepseek-reasoner' AND provider='deepseek';`);
    for (const r of await rows()) {
      if (r.uid === "other") continue;
      expect(Number(r.cny)).toBe(
        r.uid === "openai-compatible" ? 0 : r.model === "deepseek-chat" ? 6 : 7,
      );
    }
  } finally {
    await pg.close();
  }
}, 30000);

it("accounts for every call once, including 13 MiMo charges, three placeholders and USD zero", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`${usageSchema}
 INSERT INTO usage_records(id,"userId",model,provider,"createdAt",currency,"costUsd","inputTokens","outputTokens",billing)
 SELECT n::text,'member','xiaomi/mimo-v2.6-flash','xiaomi','2026-12-20','usd',99,CASE WHEN n<=13 THEN 1000000 END,CASE WHEN n<=13 THEN 1000000 END,'organization' FROM generate_series(1,16)n;
 INSERT INTO usage_records(id,"userId",model,provider,"createdAt",currency,"costUsd","inputTokens","outputTokens","totalTokens",billing) VALUES
 ('usd','member','gpt-4o','openai','2026-12-20','usd',2,1,2,3,'organization'),
 ('zero','member','gpt-4o','openai','2026-12-20','usd',0,1,2,3,'deployment'),
 ('other','member','unknown','xiaomi','2026-12-20','usd',3,1,2,3,'api_key'),
 ('proxy','member','deepseek-chat','openai-compatible','2026-12-20','usd',2,1,2,3,'api_key'),
 ('bad','member','mimo-v2.6-flash','xiaomi','2026-12-20','usd',4,1,2,4,'api_key'),
 ('empty','member','mimo-v2.6-pro','xiaomi','2026-12-20','usd',0,0,0,0,'organization');
 INSERT INTO torchling_governance.usage_record_org SELECT 'org',id FROM usage_records;`);
    const { rows } = await accountUsage(pg, "org", "member");
    const get = (model: string) => rows.find((r) => r.model === model);
    expect(get("xiaomi/mimo-v2.6-flash")).toMatchObject({
      calls: 16,
      officialCalls: 13,
      cnyCalls: 13,
      usdCalls: 0,
      missingUsage: 3,
      missingRate: 0,
      unpriced: 3,
      usd: "0",
    });
    expect(Number(get("xiaomi/mimo-v2.6-flash").cny)).toBe(39);
    expect(get("gpt-4o")).toMatchObject({ usdCalls: 2, usd: "2", cnyCalls: 0 });
    expect(get("mimo-v2.6-pro")).toMatchObject({ missingUsage: 1, cnyCalls: 0 });
    expect(get("mimo-v2.6-flash")).toMatchObject({ inconsistentUsage: 1, usdCalls: 0 });
    for (const id of ["unknown", "deepseek-chat"])
      expect(get(id)).toMatchObject({ missingRate: 1, usdCalls: 0 });
    for (const r of rows)
      expect(r.cnyCalls + r.usdCalls + r.unpriced + r.scriptedCalls).toBe(r.calls);
    expect((await accountUsage(pg, "other", null)).rows).toHaveLength(0);
  } finally {
    await pg.close();
  }
}, 30000);

it("uses Beijing half-open rate periods, direct model names, weekday peaks and separate cache buckets", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`${usageSchema}
 INSERT INTO usage_records(id,"userId",provider,model,"createdAt","inputTokens","outputTokens","cacheReadTokens","cacheWriteTokens",billing)
 SELECT uid,uid,p,m,d::timestamp-interval '8 hours',1000000,1000000,1000000,0,'api_key' FROM (VALUES
 ('before','deepseek','deepseek-flash','2026-12-06 23:59:59'),
 ('start','deepseek','deepseek/deepseek-flash','2026-12-07'),
 ('nine','deepseek','deepseek-v4-flash','2026-12-07 09:00'),
 ('noon','deepseek','deepseek-v4-flash','2026-12-07 12:00'),
 ('two','deepseek','deepseek-v4-pro','2026-12-07 14:00'),
 ('six','deepseek','deepseek-v4-pro','2026-12-07 18:00'),
 ('weekend','deepseek','deepseek-chat','2026-12-12 10:00'),
 ('last','xiaomi','mimo-v2.6-pro','2026-12-31 23:59:59'),
 ('fast','xiaomi','mimo-v2.6-pro-ultraspeed','2026-12-31'),
 ('end','xiaomi','mimo-v2.6-pro','2027-01-01'),
 ('glm','zhipu','glm-5.3-flash','2026-12-20')
 ) t(uid,p,m,d);
 INSERT INTO torchling_governance.usage_record_org SELECT 'org',id FROM usage_records;`);
    const { rows, referencePeriod } = await accountUsage(pg, "org", null);
    expect(referencePeriod.end).toBe("2027-01-01");
    expect(
      Object.fromEntries(rows.map((r) => [r.uid, r.missingRate ? null : Number(r.cny)])),
    ).toEqual({
      before: null,
      start: 5.02,
      nine: 10.04,
      noon: 5.02,
      two: 36.3,
      six: 18.15,
      weekend: 5.02,
      last: 9.025,
      fast: 90.25,
      end: null,
      glm: 3.83,
    });
  } finally {
    await pg.close();
  }
}, 30000);

it("uses yuan receipts and direct OpenRouter media costs before looking for chat tokens", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`${usageSchema}
 INSERT INTO usage_records(id,"userId",provider,model,currency,"costUsd","pricingSnapshot",billing,"operationKind","totalTokens")
 VALUES ('a','u','dashscope','happywan','cny',null,'{"costCny":2.4}','organization','video',0),
 ('b','u','volcengine-ark','ep-example','cny',null,'{"costCny":0.13}','organization','image',null),
 ('c','u','openrouter','veo','usd',0.32,null,'organization','video',0),
 ('d','u','openai-compatible','qwen','cny',null,'{"provider":"dashscope","kind":"vision","costCny":0.05}','organization','answer',1),
 ('e','u','openai-compatible','proxy','usd',0.4,null,'organization','video',0);
 INSERT INTO torchling_governance.usage_record_org SELECT 'org',id FROM usage_records;`);
    const { rows } = await accountUsage(pg, "org", null);
    const row = (model: string) => rows.find((r) => r.model === model);
    expect(row("happywan")).toMatchObject({
      family: "阿里云百炼 · 生视频",
      cny: "2.4",
      usdCalls: 0,
      missingUsage: 0,
      missingTokens: 0,
    });
    expect(row("ep-example")).toMatchObject({
      family: "火山方舟 · 生图",
      cny: "0.13",
      missingUsage: 0,
      missingTokens: 0,
    });
    expect(row("veo")).toMatchObject({ usd: "0.32", usdCalls: 1, cnyCalls: 0, missingUsage: 0 });
    expect(row("qwen").family).toBe("阿里云百炼 · 视觉");
    expect(row("proxy").unpriced).toBe(1);
  } finally {
    await pg.close();
  }
}, 30000);
