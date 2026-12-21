-- Install as governance owner after torchling-dialogues and company-private-chat.
BEGIN;
ALTER TABLE torchling_governance.direct_messages ADD COLUMN IF NOT EXISTS reply_to bigint;
CREATE TABLE IF NOT EXISTS torchling_governance.dialogue_files (
  seq bigint PRIMARY KEY REFERENCES torchling_governance.direct_messages(seq) ON DELETE CASCADE,
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 180),
  mime text NOT NULL,
  bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 10485760)
);
CREATE TABLE IF NOT EXISTS torchling_governance.dialogue_preferences (
  member_id text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('bot','human')),
  target text NOT NULL CHECK(length(target) BETWEEN 1 AND 200),
  pinned boolean NOT NULL DEFAULT false,
  muted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (member_id,kind,target)
);
GRANT SELECT,INSERT ON torchling_governance.dialogue_files TO rakazo_app;
GRANT SELECT,INSERT,UPDATE(pinned,muted) ON torchling_governance.dialogue_preferences TO rakazo_app;
ALTER TABLE torchling_governance.bot_dm_turn ADD COLUMN IF NOT EXISTS reply_to bigint,
  ADD COLUMN IF NOT EXISTS reply_answer boolean NOT NULL DEFAULT false;
GRANT INSERT(reply_to,reply_answer) ON torchling_governance.bot_dm_turn TO rakazo_app;
COMMIT;