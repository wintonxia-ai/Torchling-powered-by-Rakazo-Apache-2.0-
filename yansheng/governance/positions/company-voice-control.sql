-- Narrow enterprise voice mutations. No direct runtime write privileges.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION torchling_governance.company_voice_change(
 company text, actor text, resource text, op text, selected text, voice text,
 model text, ref text, sealed text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $voice$
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
  OR public.app_rls_bypass() OR actor IS NULL OR resource IS NULL
  OR actor IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')
  OR resource IS DISTINCT FROM nullif(current_setting('app.space_id',true),'')
 THEN RETURN false; END IF;
 PERFORM 1 FROM public.member m JOIN public."user" u ON u.id=m."userId"
 JOIN public.spaces s ON s."organizationId"=m."organizationId" AND s.id=resource
 WHERE m."organizationId"=company AND m."userId"=actor AND m.role IN ('owner','admin')
  AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  AND EXISTS(SELECT FROM torchling_governance.visible_workspaces(company,actor) v WHERE v.id=resource)
 FOR SHARE OF m,u,s;
 IF NOT FOUND THEN RETURN false; END IF;
 IF op='connect' AND length(selected)>0 AND length(ref)>0 AND length(sealed)>0
    AND voice IS NOT NULL AND model IS NOT NULL THEN
   INSERT INTO torchling_governance.company_voice(org,provider,"voiceId","speechModel","secretId",ciphertext)
   VALUES(company,selected,voice,model,ref,sealed) ON CONFLICT(org) DO UPDATE SET
    provider=excluded.provider,"voiceId"=excluded."voiceId","speechModel"=excluded."speechModel",
    "secretId"=excluded."secretId",ciphertext=excluded.ciphertext;
 ELSIF op='disconnect' AND selected IS NOT NULL THEN
   DELETE FROM torchling_governance.company_voice WHERE org=company AND provider=selected;
   RETURN true;
 ELSIF op='update' AND (voice IS NOT NULL OR model IS NOT NULL) THEN
   UPDATE torchling_governance.company_voice SET "voiceId"=coalesce(voice,"voiceId"),
    "speechModel"=coalesce(model,"speechModel")
   WHERE org=company AND (selected IS NULL OR provider=selected);
 ELSE RETURN false; END IF;
 RETURN FOUND;
END
$voice$;
REVOKE ALL ON FUNCTION torchling_governance.company_voice_change(text,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.company_voice_change(text,text,text,text,text,text,text,text,text) TO rakazo_app;
COMMIT;
