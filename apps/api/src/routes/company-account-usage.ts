import type { Pool } from "@rakazo/db";

// Beijing dates. End is exclusive. Never roll a tariff forward without verification.
const referencePeriod = { start: "2026-12-07", end: "2027-01-01" };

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
      WHEN coalesce(u."pricingSnapshot"->>'provider',u.provider)='dashscope' THEN '阿里云百炼'
      WHEN coalesce(u."pricingSnapshot"->>'provider',u.provider)='volcengine-ark' THEN '火山方舟'
      WHEN u.provider='openrouter' THEN 'OpenRouter' WHEN u.provider='openai' THEN 'OpenAI'
      ELSE u.provider END family, u.model,
      CASE WHEN u."operationKind"='image' THEN '生图' WHEN u."operationKind"='video' THEN '生视频'
       WHEN u."pricingSnapshot"->>'kind'='vision' THEN '视觉' ELSE '对话' END purpose,
      u."operationKind" IN ('image','video') AS media,
      u.provider, u.billing, u.currency, u."costUsd",
      "inputTokens" AS inp, "outputTokens" AS outp,
      coalesce("cacheReadTokens",0) AS hits, coalesce("cacheWriteTokens",0) AS writes,
      coalesce("cacheWrite1hTokens",0) AS long_writes, coalesce("reasoningTokens",0) AS reasoning,
      "totalTokens" AS total,
      "inputTokens"::bigint+"outputTokens"+coalesce("cacheReadTokens",0)+coalesce("cacheWriteTokens",0) AS computed,
      CASE WHEN jsonb_typeof("pricingSnapshot"->'costCny')='number' THEN ("pricingSnapshot"->>'costCny')::numeric END AS snapshot,
      r.source, (r.input*"inputTokens"+r.output*"outputTokens"+r.cache_read*coalesce("cacheReadTokens",0)+r.cache_write*coalesce("cacheWriteTokens",0))/1000000 AS quoted
    FROM public.usage_records u JOIN torchling_governance.usage_record_org s ON s.usage_id=u.id AND s.org=$1
    LEFT JOIN LATERAL (SELECT u."createdAt" + interval '8 hours' AS beijing) clock ON true
    LEFT JOIN LATERAL (SELECT * FROM (SELECT input,output,cache_read,cache_write,starts_at,'enterprise' AS source FROM torchling_governance.model_cny_rate
      WHERE org=$1 AND provider=u.provider AND model=u.model AND starts_at<=u."createdAt" AT TIME ZONE 'UTC' AND ends_at>u."createdAt" AT TIME ZONE 'UTC'
      AND greatest(input,output,cache_read,cache_write)<'Infinity'::numeric
      UNION ALL
      -- Domestic real-time API reference rates verified 2026-12-07. Do not use these
      -- for subscriptions, resellers, historical calls, or arbitrary compatible models.
      -- A tenant rate or a recorded CNY snapshot overrides the alias estimate.
      SELECT p.i*k,p.o*k,p.c*k,0,'-infinity'::timestamptz,'official' FROM (VALUES
        ('xiaomi','mimo-v2.6-pro',3::numeric,6::numeric,.025::numeric),
        ('xiaomi','mimo-v2.6-flash',1,2,.02),
        ('xiaomi','mimo-v2.6-pro-ultraspeed',30,60,.25),
        ('zhipu','glm-5.3-flash',.8,2.8,.23),
        ('deepseek','deepseek-flash',1,4,.02),
        ('deepseek','deepseek-v4-flash',1,4,.02),
        ('deepseek','deepseek-v4-flash-vision-exp',1,4,.02),
        -- Legacy non-thinking/thinking aliases use the same Flash reference tariff.
        ('deepseek','deepseek-chat',1,4,.02),
        ('deepseek','deepseek-reasoner',1,4,.02),
        ('deepseek','deepseek-v4-pro',4.5,13.5,.15)
      ) p(v,m,i,o,c)
      CROSS JOIN LATERAL (SELECT CASE WHEN p.v='deepseek' AND extract(isodow FROM beijing)<=5
        AND (beijing::time>=time '09:00' AND beijing::time<time '12:00' OR beijing::time>=time '14:00' AND beijing::time<time '18:00')
        THEN 2 ELSE 1 END k) peak
      WHERE u.provider=p.v AND lower(u.model) IN (p.m,p.v||'/'||p.m)
        AND u.billing IN ('api_key','organization','deployment')
        AND beijing>=$4::timestamp AND beijing<$5::timestamp
        AND (p.v='xiaomi' OR coalesce(u."cacheWriteTokens",0)=0)
      ) prices ORDER BY starts_at DESC LIMIT 1) r ON true
    WHERE ($2::text IS NULL OR u."userId"=$2)
      AND ($3::int IS NULL OR u."createdAt" >=
        date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') - ($3::int - 1)*interval '1 day' - interval '8 hours')
  ), priced AS (
    SELECT *, CASE
      WHEN provider='scripted' AND model='scripted' THEN 'scripted'
      WHEN media AND snapshot>=0 AND currency='cny' AND "costUsd" IS NULL AND provider IN ('dashscope','volcengine-ark')
        AND billing IN ('organization','api_key') THEN 'snapshot'
      WHEN NOT media AND snapshot>=0 THEN 'snapshot'
      WHEN least(inp,outp,hits,writes,total,reasoning,long_writes)<0
        OR reasoning>outp OR long_writes>writes OR total<>computed THEN 'inconsistent'
      WHEN NOT media AND coalesce(total,computed,0)=0 THEN 'missingUsage'
      WHEN NOT media AND quoted IS NOT NULL THEN source
      -- Only direct overseas accounts denominated in USD. A compatible proxy or
      -- a domestic provider's normalized cost is not evidence of settlement.
      WHEN provider IN ('openai','openrouter','anthropic','google','xai','groq','mistral')
        AND billing IN ('api_key','organization','deployment') AND (provider='openrouter' OR family NOT IN ('小米 MiMo','GLM','DeepSeek','阿里云百炼','火山方舟'))
        AND lower(currency)='usd' AND "costUsd">=0 AND "costUsd"<'Infinity'::float8 THEN 'usd'
      WHEN NOT media AND computed IS NULL THEN 'missingUsage'
      ELSE 'missingRate' END AS path
    FROM calls
  ) SELECT uid,family||' · '||purpose AS family,provider,purpose,model,count(*)::int calls,
    coalesce(sum(coalesce(total,computed)) FILTER(WHERE path<>'inconsistent'),0)::text tokens,
    coalesce(sum(CASE WHEN path='snapshot' THEN snapshot WHEN path IN ('enterprise','official') THEN quoted END),0)::text cny,
    coalesce(sum("costUsd"::numeric) FILTER(WHERE path='usd'),0)::text usd,
    count(*) FILTER(WHERE path='usd')::int AS "usdCalls",
    count(*) FILTER(WHERE path IN ('enterprise','official','snapshot'))::int AS "cnyCalls",
    count(*) FILTER(WHERE path='enterprise')::int AS "enterpriseCalls",
    count(*) FILTER(WHERE path='official')::int AS "officialCalls",
    count(*) FILTER(WHERE path='snapshot')::int AS "snapshotCalls",
    count(*) FILTER(WHERE path='scripted')::int AS "scriptedCalls",
    count(*) FILTER(WHERE path='missingUsage')::int AS "missingUsage",
    count(*) FILTER(WHERE path='missingRate')::int AS "missingRate",
    count(*) FILTER(WHERE path='inconsistent')::int AS "inconsistentUsage",
    count(*) FILTER(WHERE NOT media AND coalesce(total,computed) IS NULL)::int AS "missingTokens",
    count(*) FILTER(WHERE path IN ('missingUsage','missingRate','inconsistent'))::int AS "unpriced"
    FROM priced GROUP BY uid,family,provider,purpose,model ORDER BY family,model`,
    [org, uid, days, referencePeriod.start, referencePeriod.end],
  );
  return { rows, referencePeriod };
}
