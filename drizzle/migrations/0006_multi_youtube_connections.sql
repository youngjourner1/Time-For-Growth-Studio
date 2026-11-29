-- Multi-channel YouTube OAuth support
-- Allows a single user to connect and manage multiple official YouTube channels
-- (each with its own niche / Studio channel DNA link).
ALTER TABLE public.youtube_connections
  DROP CONSTRAINT IF EXISTS youtube_connections_pkey;

ALTER TABLE public.youtube_connections
  ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();

ALTER TABLE public.youtube_connections
  ADD PRIMARY KEY (user_id, channel_id);
