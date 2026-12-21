import type { Pool } from "@rakazo/db";

export async function accountUsage(
  tx: Pick<Pool, "query">,
  org: string,
  uid: string | null,
  days: number | null = null,
) {
  // Cache writes include the one-hour bucket. Output already includes reasoning.
  const { rows } = await tx.query(
    `WITH calls AS (
    SELECT u."userId" AS uid, CASE WHEN lower(model) ~ '(^|/)(xiaomi[-/]?)?mimo([.-]|$)' OR lower(provider) IN ('xiaomi','xiaomi-token-plan') THEN '小米 MiMo'
      WHEN lower(model) ~ '(^|/)glm([.-]|$)' OR lower(provider) IN ('zai','zai-coding-plan','zhipu') THEN 'GLM'
      WHEN lower(model) ~ '(^|/)deepseek([.-]|$)' OR lower(provider)='deepseek' THEN 'DeepSeek'
      ELSE '其他模型' END family, u.model,
      CASE WHEN lower(u.currency)='usd' AND u."costUsd" >= 0 AND u."costUsd" < 'Infinity'::float8
        THEN u."costUsd"::numeric END AS usd,
      coalesce("totalTokens", "inputTokens"::bigint + "outputTokens" + coalesce("cacheReadTokens",0) + coalesce("cacheWriteTokens",0)) AS tokens,
      CASE WHEN u.provider='scripted' AND u.model='scripted' THEN 0
        WHEN jsonb_typeof("pricingSnapshot"->'costCny')='number' AND ("pricingSnapshot"->>'costCny')::numeric>=0
          THEN ("pricingSnapshot"->>'costCny')::numeric
        WHEN r.input IS NOT NULL AND "inputTokens" IS NOT NULL AND "outputTokens" IS NOT NULL
          AND ("totalTokens" IS NULL OR "totalTokens"::bigint="inputTokens"::bigint+"outputTokens"+coalesce("cacheReadTokens",0)+coalesce("cacheWriteTokens",0))
          THEN (r.input*"inputTokens" + r.output*"outputTokens" + r.cache_read*coalesce("cacheReadTokens",0) + r.cache_write*coalesce("cacheWriteTokens",0))/1000000
        ELSE NULL END AS cny
    FROM public.usage_records u JOIN torchling_governance.usage_record_org s ON s.usage_id=u.id AND s.org=$1
    LEFT JOIN LATERAL (SELECT u."createdAt" + interval '8 hours' AS beijing) clock ON true
    LEFT JOIN LATERAL (SELECT * FROM (SELECT input,output,cache_read,cache_write,starts_at FROM torchling_governance.model_cny_rate
      WHERE org=$1 AND provider=u.provider AND model=u.model AND starts_at<=u."createdAt" AT TIME ZONE 'UTC' AND ends_at>u."createdAt" AT TIME ZONE 'UTC'
      UNION ALL
      -- Domestic real-time API reference rates verified 2026-12-07. Do not use these
      -- for subscriptions, resellers, historical calls, or arbitrary compatible models.
      -- A tenant rate or a recorded CNY snapshot overrides the alias estimate.
      SELECT p.i*k,p.o*k,p.c*k,0,'-infinity'::timestamptz FROM (VALUES
        ('xiaomi','mimo-v2.6-pro',3::numeric,6::numeric,.025::numeric),
        ('xiaomi','mimo-v2.6-flash',1,2,.02),
        ('zhipu','glm-5.3-flash',.8,2.8,.23),
        ('deepseek','deepseek-flash',1,4,.02),
        -- Legacy non-thinking/thinking aliases use the same Flash reference tariff.
        ('deepseek','deepseek-chat',1,4,.02),
        ('deepseek','deepseek-reasoner',1,4,.02),
        ('deepseek','deepseek-v4-pro',4.5,13.5,.15)
      ) p(v,m,i,o,c)
      CROSS JOIN LATERAL (SELECT CASE WHEN p.v='deepseek' AND extract(isodow FROM beijing)<=5
        AND (beijing::time>=time '09:00' AND beijing::time<time '12:00' OR beijing::time>=time '14:00' AND beijing::time<time '18:00')
        THEN 2 ELSE 1 END k) peak
      WHERE (u.provider=p.v OR (u.provider='openai-compatible' AND p.v='deepseek'
        AND p.m IN ('deepseek-chat','deepseek-reasoner'))) AND lower(u.model)=p.m AND u.billing IN ('api_key','organization','deployment')
        AND beijing>=timestamp '2026-12-07' AND beijing<timestamp '2027-01-01'
        AND (p.v='xiaomi' OR coalesce(u."cacheWriteTokens",0)=0)
      ) prices ORDER BY starts_at DESC LIMIT 1) r ON true
    WHERE ($2::text IS NULL OR u."userId"=$2)
      AND ($3::int IS NULL OR u."createdAt" >=
        date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') - ($3::int - 1)*interval '1 day' - interval '8 hours')
  ) SELECT uid,family,model,count(*)::int calls,coalesce(sum(tokens),0)::text tokens,coalesce(sum(cny),0)::text cny,
    count(*) FILTER(WHERE tokens IS NULL)::int AS "missingTokens",count(*) FILTER(WHERE cny IS NULL AND usd IS NULL)::int AS "unpriced",
    coalesce(sum(usd) FILTER(WHERE cny IS NULL),0)::text AS usd
    FROM calls GROUP BY uid,family,model ORDER BY family,model`,
    [org, uid, days],
  );
  return { rows };
}
