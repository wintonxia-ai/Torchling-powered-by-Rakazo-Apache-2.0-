-- Enterprise direct messages. Membership IDs distinguish leaving and rejoining.
BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.direct_messages (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  sender text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  recipient text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 8000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org,sender,request_id),
  CHECK (sender<>recipient)
);
CREATE INDEX IF NOT EXISTS direct_messages_pair
  ON torchling_governance.direct_messages(org,sender,recipient,seq DESC);
GRANT SELECT, INSERT ON torchling_governance.direct_messages TO rakazo_app;
GRANT USAGE ON SEQUENCE torchling_governance.direct_messages_seq_seq TO rakazo_app;
COMMIT;
