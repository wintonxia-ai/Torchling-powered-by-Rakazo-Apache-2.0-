-- Existing installations only. Run after schema.sql with psql -v org=... for the enrolled enterprise.
INSERT INTO torchling_governance.platform_reply_source(org,membership)
SELECT m."organizationId",min(m.id) FROM public.member m
JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
JOIN public.user_model_role_choices r ON r."userId"=u.id AND r.role='main' AND r.position=0
JOIN public.user_model_credentials c ON c.id=r."credentialId" AND c."userId"=u.id AND c.provider=r.provider
WHERE m."organizationId"=:'org' AND m.role IN ('admin','owner')
GROUP BY m."organizationId" HAVING count(*)=1
ON CONFLICT (org) DO NOTHING;
