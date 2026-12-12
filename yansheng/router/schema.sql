CREATE SCHEMA IF NOT EXISTS torchling_governance;
CREATE TABLE IF NOT EXISTS torchling_governance.router_versions (
  org text NOT NULL, version text NOT NULL, source text NOT NULL, digest text NOT NULL,
  registered_by text, registered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org,version)
);
CREATE TABLE IF NOT EXISTS torchling_governance.router_settings (
  org text PRIMARY KEY REFERENCES public.organization(id) ON DELETE CASCADE,
  base_connection text, version text NOT NULL, revision integer NOT NULL CHECK (revision > 0),
  updated_by text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS torchling_governance.router_changes (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  revision integer NOT NULL, base_connection text, version text NOT NULL,
  actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org,revision)
);
CREATE TABLE IF NOT EXISTS torchling_governance.router_plans (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE, run_key text NOT NULL,
  bot text NOT NULL, member_id text NOT NULL, space text NOT NULL, conversation text NOT NULL, task text NOT NULL,
  message_ref text NOT NULL, version text NOT NULL, digest text NOT NULL, revision integer NOT NULL,
  classifier text NOT NULL, executor text NOT NULL, plan jsonb NOT NULL,
  manager_bot text, delivered_message text, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org,run_key)
);

-- An administrator may make one model callable by the organization. Linked rows
-- hold no key material. Disconnecting the source or removing its member revokes the link.
ALTER TABLE public.organization_model_connections
  ADD COLUMN IF NOT EXISTS "torchlingCredentialId" text REFERENCES public.user_model_credentials(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "torchlingMemberId" text REFERENCES public.member(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS organization_model_torchling_credential ON public.organization_model_connections("torchlingCredentialId") WHERE "torchlingCredentialId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS organization_model_torchling_member ON public.organization_model_connections("torchlingMemberId") WHERE "torchlingMemberId" IS NOT NULL;

CREATE OR REPLACE VIEW torchling_governance.available_router_models AS
SELECT model.id,model."organizationId",model.provider,model."modelId",model.label
FROM public.organization_model_connections model
WHERE model."torchlingCredentialId" IS NULL OR EXISTS (
  SELECT 1 FROM public.user_model_credentials c
  JOIN public.member m ON m."userId"=c."userId"
  JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  JOIN public.secrets s ON s.id=c."secretId" AND s."userId"=c."userId" AND s.kind='model'
    AND s."spaceId" IS NULL AND s."organizationId" IS NULL
  WHERE c.id=model."torchlingCredentialId" AND c.provider=model.provider
    AND m.id=model."torchlingMemberId" AND m."organizationId"=model."organizationId" AND m.role IN ('owner','admin')
);

-- The last administrator to save the platform main list supplies its ordered roles.
-- Never enumerate other accounts' credentials or treat the routing catalog as replies.
CREATE TABLE IF NOT EXISTS torchling_governance.platform_reply_source (
  org text PRIMARY KEY REFERENCES public.organization(id) ON DELETE CASCADE,
  membership text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS torchling_governance.chat_reply_choice (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  uid text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  connection text NOT NULL CHECK (connection ~ '^reply_[a-f0-9]{64}$'),
  PRIMARY KEY (org, uid, bot)
);
CREATE OR REPLACE VIEW torchling_governance.platform_reply_models AS
SELECT src.org AS "organizationId", r.position, r.provider, r."modelId",
       'reply_' || encode(sha256(convert_to(jsonb_build_array(src.org, m.id, c.id, r.provider, r."modelId")::text, 'UTF8')), 'hex') AS id,
       r."thinkingLevel"
FROM torchling_governance.platform_reply_source src
JOIN public.member m ON m.id=src.membership AND m."organizationId"=src.org AND m.role IN ('admin','owner')
JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
JOIN public.user_model_role_choices r ON r."userId"=u.id AND r.role='main' AND r.position>=0 AND r."creditOfferingId" IS NULL
JOIN public.user_model_credentials c ON c.id=r."credentialId" AND c."userId"=u.id AND c.provider=r.provider
JOIN public.secrets s ON s.id=c."secretId" AND s."userId"=u.id AND s.kind='model'
  AND s."spaceId" IS NULL AND s."organizationId" IS NULL;
