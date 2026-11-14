create table public.profiles (
  id uuid primary key,
  email text,
  display_name text,
  created_at timestamptz not null default now()
);
grant select, insert, update on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;
create policy "own profile" on public.profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());

create table public.channels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  description text default '',
  niche text default 'Self-improvement / personal development',
  is_default boolean not null default false,
  dna jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.channels to authenticated;
grant all on public.channels to service_role;
alter table public.channels enable row level security;
create policy "own channels" on public.channels for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create table public.characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  channel_id uuid references public.channels(id) on delete cascade,
  name text not null,
  description text default '',
  canonical_prompt text default '',
  negative_prompt text default '',
  reference_image_url text,
  spec jsonb not null default '{}'::jsonb,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
grant select, insert, update, delete on public.characters to authenticated;
grant all on public.characters to service_role;
alter table public.characters enable row level security;
create policy "own characters" on public.characters for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  channel_id uuid references public.channels(id) on delete set null,
  character_id uuid references public.characters(id) on delete set null,
  title text not null,
  topic text not null,
  duration_minutes int not null default 8,
  content_pillar text,
  instructions text,
  visual_style text,
  status text not null default 'draft',
  pipeline jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.projects to authenticated;
grant all on public.projects to service_role;
alter table public.projects enable row level security;
create policy "own projects" on public.projects for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.owns_project(_project_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.projects p where p.id = _project_id and p.user_id = auth.uid())
$$;

create table public.research (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  audience text,
  audience_problem text,
  angle text,
  angle_reason text,
  findings jsonb not null default '[]'::jsonb,
  sources jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table public.scripts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  outline jsonb not null default '[]'::jsonb,
  body text not null default '',
  word_count int not null default 0,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.fact_checks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  claim text not null,
  status text not null default 'NEEDS_REVIEW',
  note text,
  source text,
  created_at timestamptz not null default now()
);

create table public.scenes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  scene_number int not null,
  narration text not null default '',
  start_seconds numeric not null default 0,
  end_seconds numeric not null default 0,
  duration_seconds numeric not null default 0,
  visual_goal text,
  character_action text,
  emotion text,
  environment text,
  camera text,
  composition text,
  lighting text,
  metaphor text,
  props text,
  image_prompt text default '',
  negative_prompt text default '',
  status text not null default 'PENDING',
  image_url text,
  approval_status text not null default 'PENDING',
  qc_status text,
  qc_note text,
  regeneration_reason text,
  retry_count int not null default 0,
  created_at timestamptz not null default now(),
  unique (project_id, scene_number)
);
create index scenes_project_idx on public.scenes(project_id, scene_number);

create table public.thumbnails (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  concept text,
  emotional_angle text,
  curiosity_angle text,
  suggested_text jsonb not null default '[]'::jsonb,
  prompt text,
  negative_prompt text,
  image_url text,
  status text not null default 'PENDING',
  created_at timestamptz not null default now()
);

create table public.voiceovers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  provider text,
  voice text,
  speed numeric default 1,
  status text not null default 'NOT_CONFIGURED',
  audio_url text,
  error text,
  created_at timestamptz not null default now()
);

create table public.captions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  srt text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.metadata (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.projects(id) on delete cascade,
  title_options jsonb not null default '[]'::jsonb,
  selected_title text,
  description text default '',
  tags jsonb not null default '[]'::jsonb,
  hashtags jsonb not null default '[]'::jsonb,
  chapters jsonb not null default '[]'::jsonb,
  pinned_comment text,
  updated_at timestamptz not null default now()
);

create table public.quality_checks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  scope text not null,
  status text not null default 'PENDING',
  findings jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table public.exports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  status text not null default 'PENDING',
  notes text,
  created_at timestamptz not null default now()
);

create table public.api_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  project_id uuid references public.projects(id) on delete set null,
  kind text not null,
  provider text,
  model text,
  units int not null default 1,
  success boolean not null default true,
  created_at timestamptz not null default now()
);
grant select, insert on public.api_usage to authenticated;
grant all on public.api_usage to service_role;
alter table public.api_usage enable row level security;
create policy "own usage" on public.api_usage for select to authenticated using (user_id = auth.uid());
create policy "insert usage" on public.api_usage for insert to authenticated with check (user_id = auth.uid());

create table public.user_settings (
  user_id uuid primary key,
  prefs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
grant select, insert, update on public.user_settings to authenticated;
grant all on public.user_settings to service_role;
alter table public.user_settings enable row level security;
create policy "own settings" on public.user_settings for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['research','scripts','fact_checks','scenes','thumbnails','voiceovers','captions','metadata','quality_checks','exports']
  loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own via project" on public.%I for all to authenticated using (public.owns_project(project_id)) with check (public.owns_project(project_id))', t);
  end loop;
end $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare ch uuid;
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'display_name', split_part(coalesce(new.email,'creator'), '@', 1)));

  insert into public.channels (user_id, name, description, niche, is_default, dna)
  values (new.id, 'Time For Growth', 'Self-improvement storytelling for teenagers and young adults.',
    'Self-improvement / personal development', true,
    jsonb_build_object(
      'target_audience','Teenagers and young adults (13-25)',
      'audience_problems', jsonb_build_array('procrastination','low motivation','poor sleep','phone distraction','feeling behind','no study system','low confidence','money stress'),
      'content_pillars', jsonb_build_array('mindset','discipline','habits','productivity','studying','confidence','social skills','health','sleep','financial literacy','routines','goal setting','time management','procrastination','focus','consistency'),
      'tone', jsonb_build_array('calm','motivational','relatable','intelligent','practical','emotional when appropriate','occasionally humorous'),
      'storytelling_style','Story-led teaching: hook, problem, story, insight, practical steps, emotional payoff',
      'visual_style','Minimalist 2D hand-drawn storytelling illustration, clean black outlines, off-white backgrounds, cinematic composition',
      'title_style','Clear, curiosity-driven, honest, no misleading clickbait',
      'description_style','Natural, accurate, keyword-aware without stuffing, ends with a genuine CTA',
      'cta_style','Calm invitation to subscribe and apply one idea today',
      'banned_topics', jsonb_build_array('fake statistics','medical advice','get-rich-quick claims'),
      'content_rules', jsonb_build_array('original scripts only','no copying other creators','no invented research','vary structure per topic'),
      'default_aspect_ratio','16:9',
      'default_resolution','1920x1080'
    ))
  returning id into ch;

  insert into public.characters (user_id, channel_id, name, description, canonical_prompt, negative_prompt, is_default, spec)
  values (new.id, ch, 'JAY',
    'Recurring minimalist 2D hand-drawn protagonist representing the audience.',
    'JAY, a minimalist 2D hand-drawn cartoon character: large simple round off-white head slightly oversized for his body, exactly three short black hair strands, two small black oval eyes, simple curved black eyebrows, small expressive mouth, thin neck, thin arms and thin legs, oversized plain black T-shirt, loose blue knee-length shorts, white low-top sneakers, clean smooth black hand-drawn outlines, flat 2D with minimal soft shading, subtle hand-drawn texture',
    'photorealistic, 3D render, anime, realistic human, different character, different hairstyle, different clothing, realistic hair, extra limbs, extra fingers, malformed hands, distorted face, inconsistent proportions, duplicate character, random people, text, captions, subtitles, logo, watermark, signature, cluttered background, unrelated objects, inconsistent art style',
    true,
    jsonb_build_object(
      'art_style','minimalist 2D hand-drawn storytelling illustration',
      'line_style','clean smooth black hand-drawn outlines',
      'background_preference','clean off-white or light neutral backgrounds unless the scene requires another environment',
      'default_aspect_ratio','16:9',
      'default_resolution','1920x1080',
      'hard_rules', jsonb_build_array(
        'JAY must remain recognizable across the entire video',
        'Do not change canonical clothing unless the scene requires a temporary contextual variation',
        'Never realistic, 3D or anime',
        'No text or watermarks in images',
        'Not every scene is happy or smiling',
        'Do not reuse the same pose and camera angle unnecessarily'
      )));

  insert into public.user_settings (user_id, prefs)
  values (new.id, jsonb_build_object('image_model','google/gemini-3-pro-image','aspect_ratio','16:9','voice_provider','none'));

  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();