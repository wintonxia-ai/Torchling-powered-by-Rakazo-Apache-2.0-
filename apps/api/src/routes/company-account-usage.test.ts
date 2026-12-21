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
 "totalTokens" int,"inputTokens" int,"outputTokens" int,"cacheReadTokens" int,"cacheWriteTokens" int,"pricingSnapshot" jsonb,billing text);`;

it("prices private chat calls with organization or deployment billing and leaves unknown history unpriced", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`${usageSchema}
 INSERT INTO usage_records(id,"userId",provider,model,"createdAt","inputTokens","outputTokens",billing)
 SELECT uid,uid,'openai-compatible','deepseek-chat','2026-12-20 02:00',1000,200,billing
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

it("prices both Flash aliases on both channels with cache hits, peak rates and override precedence", async () => {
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
      expect(Number(r.cny)).toBe(r.uid === "other" ? 0 : 5.02);
      expect(r.unpriced).toBe(r.uid === "other" ? 1 : 0);
    }
    await pg.exec(`UPDATE usage_records SET "createdAt"='2026-12-21 02:00';
 INSERT INTO torchling_governance.model_cny_rate VALUES ('org','deepseek','deepseek-chat',3,2,1,0,'2026-12-01','2027-01-01');
 UPDATE usage_records SET "pricingSnapshot"='{"costCny":7}' WHERE model='deepseek-reasoner' AND provider='deepseek';`);
    for (const r of await rows()) {
      if (r.uid === "other") continue;
      expect(Number(r.cny)).toBe(
        r.uid === "openai-compatible" ? 10.04 : r.model === "deepseek-chat" ? 6 : 7,
      );
    }
  } finally {
    await pg.close();
  }
}, 30000);
