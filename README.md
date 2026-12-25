# Time-For-Growth-Studio

Time-For-Growth-Studio is a React/TanStack application with a Supabase-backed AI video-production workflow. It keeps the existing project/channel UI and builds scripts, fact-check triage, scene storyboards, image prompts, captions, YouTube metadata, quality reports, and export archives.

## Requirements

- Node.js 22 or newer and npm
- A Supabase project with Auth and PostgreSQL enabled
- At least one server-side writing AI key (Gemini, OpenRouter, OpenAI, or a local Ollama endpoint)
- Supabase Auth and database configured for the local app

## Local development

```sh
cp .env.example .env
# Fill in your own values in .env; never commit this file.
# For the local app scheduler, set ENABLE_IN_PROCESS_SCHEDULER=true in .env.
npm install
npm run dev
```

Keep this app process running for local autonomous calendar and pipeline execution. `npm run dev` starts Vite/TanStack, then the server starts one in-process scheduler on the first app request. Set `ENABLE_IN_PROCESS_SCHEDULER=true` and optionally `IN_PROCESS_SCHEDULER_INTERVAL_MS=60000`; the local scheduler immediately runs one calendar-and-pipeline cycle, serializes overlapping ticks, and ignores values below 15 seconds. It is guarded so duplicate server-module initialization creates only one scheduler instance. This scheduler does not start or replace the separate local FFmpeg render worker.

On Windows, `npm run dev` also opens the Hub in the .NET 10 desktop host for the Concat native-window integration; the .NET Windows Desktop and WebView2 runtimes are required. Install Concat separately. Use `npm run dev:web` for browser-only development. The desktop bridge supports independent edit projects, private asset staging, native save confirmation, and Hub export registration; its actual Concat window behavior still needs testing against an installed Concat build. See [the desktop bridge notes](./docs/desktop-concat-bridge.md).

Useful checks:

```sh
npm run typecheck
npm run lint
npm run build
```

## Environment variables

See [`.env.example`](./.env.example) for the variable names. `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and their `VITE_` counterparts point to the same Supabase project. `SUPABASE_SERVICE_ROLE_KEY` is privileged and must exist only in server-side environment variables. Provider keys are optional individually, but at least one writing provider must be configured. This app does not send AI requests to Lovable. Never expose provider keys or the service-role key through `VITE_` variables.

Local scheduler configuration:

- `ENABLE_IN_PROCESS_SCHEDULER=true` enables calendar and pipeline ticks while this app server is running. `false` disables them; external cron or `pg_cron` should be used instead.
- `IN_PROCESS_SCHEDULER_INTERVAL_MS=60000` controls the tick interval. The server applies a 15-second minimum and defaults to 60 seconds.
- `USER_SECRETS_ENCRYPTION_KEY` must be a stable base64-encoded 32-byte key before saving user-provided AI or YouTube API secrets. Back it up; changing or losing it prevents decrypting saved secrets.
- `WIKIMEDIA_USER_AGENT` must identify the application and provide an operator support URL or email before Wikimedia research use.

## Database setup

Apply the numbered SQL migrations in `drizzle/migrations` to the same Supabase project, in numeric order, including `0002_pipeline_security_reliability.sql`, `0004_youtube_connection.sql`, and `0005_generated_voiceover_audio.sql`. Back up production data before applying schema changes. Migration `0002` adds fenced background-job locks, persistent rate limiting, AI-output checkpoints, a unique caption constraint, and the private `generated-assets` Storage bucket. Migration `0004` creates a server-only table for encrypted YouTube refresh tokens. Migration `0005` allows private WAV voiceover assets in the existing bucket. These migrations assume migrations `0000` and `0001` have already run.

Migration `0007_v2_evidence_rights_foundation.sql` adds the evidence, source snapshot, claim evidence, media asset, rights, and publishing-blocker foundation. Apply it before entering data or relying on publishing-blocker checks. Existing projects remain readable until it is applied; the Sources & Rights tab reports empty foundation records until the migration is available.

Migration `0008_phase1_publish_safety.sql` adds stable claim identities, immutable render-input manifests, publish attempts, and the fail-closed publishing gate. Apply both migrations `0007` and `0008` before rendering or publishing. Public and unlisted publishing is available only through the approved project-render workflow; direct uploads are private drafts, and video visibility promotions through YouTube editing are blocked. Unknown or unapproved rights, unsupported claims, incomplete render provenance, or failed/missing final quality checks block publishing. Review asset rights in the project's Sources & Rights tab.

Migration `0009_research_and_niche_packs.sql` adds reusable niche settings and source-backed research packages. Apply it after `0007` and `0008` to use the Research workflow. Configure `WIKIMEDIA_USER_AGENT` with the application name/version and an operator contact URL or email before using research. The initial adapter searches and snapshots Wikipedia reference text under its CC BY-SA attribution terms; it does not treat Wikipedia as primary evidence or mark extracted claims verified. AI-assisted claim extraction may incur charges from the configured AI provider. Review exact quotations in Sources & Rights and approve the research package before script generation. Football and history are validation packs for the same universal engine, not separate products. Public publishing remains approval-gated.

Migration `0010_durable_missions_jobs_calendar.sql` adds one content mission with multiple immutable production runs, durable pipeline/voiceover jobs, worker attempts and leases, stage-output manifests, notifications, and calendar slots/occurrences. Apply it after `0009`. Migration `0013_calendar_production_queue.sql` requires calendar slots to select an owned channel, records occurrence failures, and atomically creates a durable production job when auto-production is enabled. Migration `0014_exhausted_worker_recovery.sql` marks jobs failed and missions blocked when a worker lease expires at the configured attempt limit, instead of reclaiming them indefinitely. Migration `0015_durable_remote_render_jobs.sql` adds immutable storage-backed render inputs, render-job claims/cancellation, progress records, and atomic render completion after technical QC. Migration `0016_render_output_storage.sql` allows MP4 output in the private `generated-assets` bucket while preserving its existing MIME types. Apply migrations in numeric order. Existing slots without a channel are paused and receive a notification; edit them to select a channel before resuming. The scheduled worker discovers durable jobs directly, and database claim functions record attempts atomically. Occurrence keys include the slot, local date/time, canonical timezone, and normalized occurrence identifier. Ambiguous fall-back times choose the earlier instant; nonexistent spring-forward times are recorded as skipped. Late slots can run on the next tick, be marked missed after their grace period, or wait for review. Automatic publishing remains off; public publishing still requires the separate approval-gated workflow. Trigger.dev remains a later workflow-engine evaluation, not an additional dependency to install now.

Migration `0017_concat_edit_projects.sql` adds owner-scoped metadata for multiple native Concat edits per production and raises the private `generated-assets` bucket's per-object limit to 5 GB for native exports. Apply it after migrations `0000`–`0016` before using the Windows Concat integration. Native timeline state remains in each local Concat project; this table stores references and integration metadata only.

The application uses Supabase SQL migrations as its deployment source of truth. `drizzle/schema.ts` is not a complete representation of the production schema, so do not run `drizzle-kit generate` against it to modify production tables. `DATABASE_URL` (or legacy `LOVABLE_DB_MIGRATION_URL`) is only for migration tooling where applicable.

## YouTube channel connection

The Settings page can connect a YouTube channel using Google's OAuth flow. In Google Cloud, enable YouTube Data API v3 and YouTube Analytics API, create a Web application OAuth client, and add the exact `YOUTUBE_REDIRECT_URI` value as an authorized redirect URI. For the local dev server, the redirect URI is `http://localhost:8080/api/youtube/oauth/callback`; use your deployed HTTPS URL for production. Configure the YouTube environment variables in `.env` for local work and in the server deployment's secret settings for production. The OAuth client ID and secret must come from your Google Cloud project. Generate `YOUTUBE_TOKEN_ENCRYPTION_KEY` as base64 for 32 random bytes, and set `YOUTUBE_OAUTH_STATE_SECRET` to a separate random secret of at least 32 characters. Do not use `VITE_` prefixes or commit real secrets.

The OAuth consent screen must include the authorized account as a test user until the app has the required Google verification. Sign in with the account that manages channel `UC4PFniUnkpdyuEYi0JRBiqA`; the callback rejects a different channel. The app stores only an encrypted refresh token on the server; access tokens are refreshed server-side. The Settings connection can read channel videos, playlists, comments, and analytics; upload private drafts; edit video details and thumbnails; create/edit playlists; add videos to playlists; and reply to or moderate comments. Public/unlisted publishing and visibility promotions are restricted to the approved project-render workflow. Server-side `SUPABASE_SERVICE_ROLE_KEY` is also required for the encrypted connection store and must never be exposed to the browser.

Generate the encryption key and state secret locally, then add their output to your local `.env` or deployment secret manager (never to chat or source control):

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

## Background processing

For local development, set `ENABLE_IN_PROCESS_SCHEDULER=true` before starting `npm run dev`. The app server starts one guarded in-process scheduler that runs both calendar and pipeline ticks immediately and at `IN_PROCESS_SCHEDULER_INTERVAL_MS` (default `60000`, minimum `15000`). Keep the app server running; projects continue processing when you close the browser. The browser only polls progress. This local scheduler uses the Supabase service-role key already configured in `.env`; it does not require `CRON_SECRET`. If you run a separate external cron scheduler, leave `ENABLE_IN_PROCESS_SCHEDULER=false` to avoid duplicate processing.

For a remote deployment, either configure an external scheduler (cron/GitHub Actions/Supabase `pg_cron`) to `POST` to `/api/public/hooks/pipeline-tick` with the header:

```text
Authorization: Bearer <the exact CRON_SECRET value>
```

or set `ENABLE_IN_PROCESS_SCHEDULER=true` (and optional `IN_PROCESS_SCHEDULER_INTERVAL_MS=60000`) when self-hosting a persistent Node/Docker server. Requests to `/api/public/hooks/pipeline-tick` accept `CRON_SECRET` (with `LOVABLE_CRON_SECRET` fallback during transition) or the optional previous rotation secret. Keep secrets in scheduler/deployment configuration, not client code.

The runner checkpoints AI outputs and progress in the database, uses fencing tokens for project locks, leases durable jobs, and retries failed stages. Persistent execution still depends on the scheduler being configured and on the hosting platform's request-duration limits. Verify the endpoint and the logs in the target deployment before relying on unattended production.

The current durable pipeline is not yet a complete autonomous renderer: it creates research/script/storyboard/metadata/shorts/captions and performs editorial QC, while voiceover, asset acquisition, FFmpeg rendering, technical QC, packaging, and publishing are still separate workflows. Research approval remains required before script generation. Do not treat a queued calendar job or an editorial QC pass as a completed video or as authorization to publish. Public YouTube publishing remains manual and approval-gated.

## Media generation and export limitations

Settings can load model catalogs for saved Groq, Gemini, OpenRouter, OpenAI, DeepSeek, and Mistral keys. Custom/local endpoints remain manually configurable. Catalog membership does not guarantee that a model supports every task, so select a task-compatible model and test it where available.

Image generation is authenticated, rate-limited, and stores embedded base64 image responses in Supabase Storage. Select a saved OpenRouter image model or Gemini image model in Settings; there is no Lovable image fallback. The `generated-assets` bucket is private. Scene records store an internal object reference; the workspace issues short-lived signed URLs after checking project ownership. The server never fetches arbitrary provider-returned URLs.

Voiceover generation is available from the Render tab when an OpenRouter audio-output or Gemini TTS model is selected in Settings. It queues a server-side background task, reads the saved scene narration, generates audio with the provider's preset voices, and stores it privately with the project. Apply migration `0005_generated_voiceover_audio.sql` before generating audio. Neither integration provides voice cloning.

The Render tab can also generate a 30-second instrumental soundtrack with the configured Gemini key and selected Lyria model, then loop and fade it to fit the video. This requires an enabled Gemini key in Settings and may incur provider charges. Audio polish uses local FFmpeg to reduce noise, balance voice loudness, duck music under narration, and fade the music. Optional visual polish adds subtle color/sharpness adjustments; AI motion graphics uses a configured text model to create short, scene-timed callouts. AI generation options are explicit and may incur provider charges. Each render is saved as a separate file.

Apply `0011_asset_ingestion_and_rights_review.sql` after migrations `0007`–`0010` to enable asset approval enforcement. Sources & Rights offers **Openverse**, **Wikimedia Commons**, and optional **Pexels** (`PEXELS_API_KEY`) photo and MP4 B-roll discovery, one-click SSRF-safe HTTPS stock import directly onto a scene with prefilled license metadata, private media uploads (50 MB maximum, PNG/JPEG/WebP/MP4), project media inventory, scene links, attribution previews, and a human rights-review form. Stock imports and uploads are stored in the private `generated-assets` bucket, checksummed, linked to the selected scene, and remain unapproved until human review passes the server-side rights checks. Identical assets in a project reuse the checksum-matched media record.
Apply `0012_growth_policy_observability.sql` after `0011` to enable immutable, versioned channel strategy profiles, append-only content-policy reviews, rights/publishing audit events, and YouTube analytics snapshots. Configure channel strategy under Channels & DNA; it informs content generation while keeping the engine universal. Advisory QC warnings no longer block a render by themselves; deterministic failures and server-side research, rights, quality, and publish gates remain blockers. Public/unlisted publishing still requires a user-approved final render. The publish form requires an explicit realistic synthetic-media disclosure decision, which is included in the immutable YouTube metadata manifest.
Set server-only `USER_SECRETS_ENCRYPTION_KEY` to a base64-encoded random 32-byte key before saving new user-provided AI or YouTube Data API keys. Never use a `VITE_` prefix or commit the key. Legacy plaintext keys remain readable for migration compatibility and are encrypted when settings are next saved; rotate or re-enter saved keys if the encryption key is lost.
YouTube analytics snapshots capture both daily channel-level metrics and per-video 28-day metrics (`views`, `estimatedMinutesWatched`, `averageViewDuration`, `likes`, `comments`, `subscribersGained`). Audience-retention points and traffic-source breakdowns remain reserved for future expansion. Analytics API availability and metric permissions depend on the linked account.

The initial compositor remains the existing FFmpeg renderer; no Remotion or Motion Canvas package is installed. Remotion's separate licensing requirements are a reason to evaluate it before adoption, not to bundle it alongside another compositor. The scene animation router supports the current image-motion and motion-graphics path, with explicit FFmpeg fallback for unsupported 3D/Lottie/AI-video requests. Render requests now persist their timeline and checksummed inputs in Supabase Storage, queue a durable database job, and are processed by a separate Node worker. Run `npm run worker:render` on a persistent Node host with `ffmpeg` and `ffprobe` installed and `SUPABASE_URL` plus `SUPABASE_SERVICE_ROLE_KEY` injected into the worker environment. The browser only polls status; job leases recover after worker restarts, while completed MP4s are stored in the private `generated-assets` bucket. Deploy the worker as a supervised service and apply migrations through `0016` before enabling render requests. Fixed-FPS checks, audio peak/clipping checks, preview frames, and technical QC are recorded. Optional local whisper.cpp SRT alignment is enabled by setting `WHISPER_CPP_BINARY` and an absolute `WHISPER_CPP_MODEL` path in the app server environment; set `WHISPER_CPP_LANGUAGE` only when a specific language is required. Without those settings or saved captions, timing falls back to narration-based estimates.

For Render, create a Background Worker from the connected Git repository and set its Dockerfile path to `Dockerfile.render-worker`. The image installs FFmpeg/ffprobe and runs the durable worker. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` as private service environment variables; never expose the service-role key to the browser. Choose an always-on worker plan appropriate for continuous processing, then deploy only after migrations through `0016` are applied. The service must stay running for queued work to progress while the browser is closed.

For a no-cost local Windows worker, keep this PC powered on and signed in, then run `scripts/register-local-render-worker.ps1` in PowerShell from the project directory. It registers a non-admin Task Scheduler job that starts the worker at sign-in, restarts it after failures, and loads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the local `.env`. The browser may be closed; the PC must remain awake and connected. Check it with `Get-ScheduledTask -TaskName TimeForGrowthRenderWorker` and `Get-ScheduledTaskInfo -TaskName TimeForGrowthRenderWorker`. Stop it with `Stop-ScheduledTask -TaskName TimeForGrowthRenderWorker` and remove its automatic startup with `Unregister-ScheduledTask -TaskName TimeForGrowthRenderWorker`.

The Production Asset ZIP downloads a bundle of scripts, storyboard data, prompts, metadata, QC output, captions, and available stored images. Voiceover audio is not packaged in the ZIP (compose final MP4s directly in the studio Render Video tab). Automated fact-checking is currently source-triage and does not browse the web or independently verify sources. Review flagged claims before publishing.

The evidence-and-rights foundation adds source snapshots, stable claims, claim-evidence, media asset, rights, immutable render-input, and publish-attempt records. Research discovery supports **multi-source collection** across OpenAlex scholarly works, arXiv preprints, Wikipedia (when `WIKIMEDIA_USER_AGENT` is configured), and user-supplied HTTPS reference URLs with SSRF protection, and can also run automatically in the background pipeline prior to claim approval. Publishing blockers are enforced server-side and require the migrations above. The system can reduce provenance, quality, and monetization risks but cannot guarantee YouTube monetization or channel growth.

## Security notes

- Keep `.env` and all deployment secrets private. `.gitignore` excludes local environment files; `.env.example` contains placeholders only.
- Do not grant browser clients access to the Supabase service-role key.
- The `generated-assets` bucket is private. The application returns short-lived signed image URLs only after checking project access; do not make this bucket public unless you intentionally want all generated images to be anonymously readable.
- Apply migrations to a staging Supabase project and verify auth, scheduler authentication, image generation, resume-after-failure, and archive downloads before production rollout.

## Standalone Studio & Docker Self-Hosting

This application runs standalone on Node.js 22+ with Supabase Auth/PostgreSQL and FFmpeg, without requiring external Lovable or CapCut tooling.

To run the full studio (`web` with `ENABLE_IN_PROCESS_SCHEDULER=true`, FFmpeg, Edge-TTS, and `/api/health`) alongside the durable `render-worker` container:

```sh
cp .env.example .env
# Fill in SUPABASE_*, provider keys, and OAuth secrets in .env
docker compose up --build
```

The web studio listens on `http://localhost:8080` and exposes `GET /api/health` for container healthchecks. Run `docker compose --profile kokoro up --build` to include the free local **Kokoro-82M** TTS container (`KOKORO_BASE_URL=http://kokoro:8880`).

## Remote AI Agents (Claude & ChatGPT from Anywhere, $0 Cloud Hosting)

Time-For-Growth-Studio includes a built-in **Remote MCP (Model Context Protocol)** server over **Streamable HTTP** (`/api/mcp`) with full **OAuth 2.1**, **RFC 9728 Protected Resource Metadata**, **RFC 7591 Dynamic Client Registration**, and **PKCE (`S256`)** (apply `drizzle/migrations/0019_remote_mcp_oauth.sql`), plus a headless stdio server (`npm run mcp`) for local Claude Desktop / Cursor clients.

To connect Claude Web / Mobile or ChatGPT Apps from anywhere without paying for cloud GPUs:
1. Run `docker compose up --build` (or `npm run dev:web` + `npm run worker:render`) on your machine.
2. Expose port `8080` securely over HTTPS using a **free Cloudflare Tunnel** (`cloudflared tunnel --url http://localhost:8080` or a named Cloudflare Zero Trust tunnel on your own domain).
3. Add **`https://<your-tunnel-domain>/api/mcp`** as a Custom Connector in Claude or ChatGPT and sign in with your Studio email/password on the `/oauth/authorize` screen.
4. Create standalone Shorts (`studio_create_and_start_project`), synthesize **Kokoro-82M / Edge-TTS** narration (`studio_synthesize_voiceover`), generate/import scene visuals & B-roll (`studio_generate_visuals`), trigger **Skia + FFmpeg** rendering (`studio_render_mp4`), and receive signed MP4 download links directly inside the chat.

### Kokoro TTS & Skia Overlay Renderer
- **Kokoro-82M Neural Voices**: Select `Kokoro Michael`, `Adam`, `Fenrir`, `Heart`, `Bella`, `George`, or `Emma` in **Render & Edit** or **Channels & DNA**. Uses `KOKORO_BASE_URL` (e.g. `kokoro-fastapi-cpu`) or `ENABLE_IN_PROCESS_KOKORO=true`, automatically falling back to free **Edge-TTS** when no Kokoro runtime is active.
- **Skia Motion Graphics & Kinetic Captions**: The FFmpeg renderer automatically composites GPU/Rust-backed Skia transparent PNG overlays (`@napi-rs/canvas`) for rounded caption pills, outline stroke subtitles, accent callout cards, and scene badges (set `RENDER_DISABLE_SKIA=true` to revert to pure FFmpeg `drawtext`).

## Free-first AI and short-form production

The AI provider router tries configured free-tier Gemini and OpenRouter providers first, then an optional Ollama model. Paid fallbacks are disabled unless `AI_ALLOW_PAID_FALLBACK=true` is explicitly set. Configure `OLLAMA_BASE_URL` and `OLLAMA_MODEL` to enable a local fallback; see `AI_PROVIDERS_AND_SHORTS.md` for the setup and hosting caveats. Free hosted providers still have quotas.

Every long-form production pipeline creates three short-form video packages by default. The versioned channel strategy can configure 1–10 derivatives per mission; script changes invalidate stale packages. The project workspace has a **Shorts** tab with direct 9:16 Short MP4 rendering as well as script, metadata, and image-prompt downloads. The Production Asset ZIP includes each short's script, scene prompts, captions, metadata, and JSON package. Apply `drizzle/migrations/0003_short_form_pipeline.sql` after the existing migrations so short packages are invalidated when the long-form script changes.
