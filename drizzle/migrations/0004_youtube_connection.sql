CREATE TABLE IF NOT EXISTS public.youtube_connections (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id text NOT NULL,
  channel_title text NOT NULL,
  channel_thumbnail_url text,
  refresh_token_ciphertext text NOT NULL,
  scopes text[] NOT NULL DEFAULT ARRAY[]::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.youtube_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.youtube_connections FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.youtube_connections TO service_role;
