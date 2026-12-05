# Time For Growth Hub

Time For Growth Hub is a React/TanStack application with a Supabase-backed AI video-production workflow. It keeps the existing project/channel UI and builds scripts, fact-check triage, scene storyboards, image prompts, captions, YouTube metadata, quality reports, and export archives.

## Requirements

- Node.js 22 or newer and npm
- A Supabase project with Auth and PostgreSQL enabled
- At least one server-side writing AI key (Gemini, OpenRouter, OpenAI, or a local Ollama endpoint)
- Supabase Auth and database configured for the local app

## Local development

```sh
cp .env.example .env
# Fill in your own values in .env; never commit this file.
npm install
npm run dev
```

Useful checks:

```sh
npm run typecheck
npm run lint
npm run build
```

## Environment variables

See [`.env.example`](./.env.example) for the variable names. `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and their `VITE_` counterparts point to the same Supabase project. `SUPABASE_SERVICE_ROLE_KEY` is privileged and must exist only in server-side environment variables. Provider keys are optional individually, but at least one writing provider must be configured. This app does not send AI requests to Lovable. Never expose provider keys or the service-role key through `VITE_` variables.

## Database setup

Apply the numbered SQL migrations in `drizzle/migrations` to the same Supabase project, in numeric order, including `0002_pipeline_security_reliability.sql`, `0004_youtube_connection.sql`, and `0005_generated_voiceover_audio.sql`. Back up production data before applying schema changes. Migration `0002` adds fenced background-job locks, persistent rate limiting, AI-output checkpoints, a unique caption constraint, and the private `generated-assets` Storage bucket. Migration `0004` creates a server-only table for encrypted YouTube refresh tokens. Migration `0005` allows private WAV voiceover assets in the existing bucket. These migrations assume migrations `0000` and `0001` have already run.

Migration `0007_v2_evidence_rights_foundation.sql` adds the evidence, source snapshot, claim evidence, media asset, rights, and publishing-blocker foundation. Apply it before entering data or relying on publishing-blocker checks. Existing projects remain readable until it is applied; the Sources & Rights tab reports empty foundation records until the migration is available.

The application uses Supabase SQL migrations as its deployment source of truth. `drizzle/schema.ts` is not a complete representation of the production schema, so do not run `drizzle-kit generate` against it to modify production tables. `LOVABLE_DB_MIGRATION_URL` is only for migration tooling where applicable.

## YouTube channel connection

The Settings page can connect a YouTube channel using Google's OAuth flow. In Google Cloud, enable YouTube Data API v3 and YouTube Analytics API, create a Web application OAuth client, and add the exact `YOUTUBE_REDIRECT_URI` value as an authorized redirect URI. For the local dev server, the redirect URI is `http://localhost:8080/api/youtube/oauth/callback`; use your deployed HTTPS URL for production. Configure the YouTube environment variables in `.env` for local work and in the server deployment's secret settings for production. The OAuth client ID and secret must come from your Google Cloud project. Generate `YOUTUBE_TOKEN_ENCRYPTION_KEY` as base64 for 32 random bytes, and set `YOUTUBE_OAUTH_STATE_SECRET` to a separate random secret of at least 32 characters. Do not use `VITE_` prefixes or commit real secrets.

The OAuth consent screen must include the authorized account as a test user until the app has the required Google verification. Sign in with the account that manages channel `UC4PFniUnkpdyuEYi0JRBiqA`; the callback rejects a different channel. The app stores only an encrypted refresh token on the server; access tokens are refreshed server-side. The Settings connection can read channel videos, playlists, comments, and analytics; upload videos (private by default); edit video details and thumbnails; create/edit playlists; add videos to playlists; and reply to or moderate comments. Review every visibility change before saving, especially setting a video to Public. Server-side `SUPABASE_SERVICE_ROLE_KEY` is also required for the encrypted connection store and must never be exposed to the browser.

Generate the encryption key and state secret locally, then add their output to your local `.env` or deployment secret manager (never to chat or source control):

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

## Background processing

For local development, `npm run dev` starts an in-process scheduler that checks for queued projects immediately and then every five seconds, so new projects and retries are picked up quickly. Keep the local server running; projects continue processing when you close the browser. The browser only polls progress. This local scheduler uses the Supabase service-role key already configured in `.env`; it does not call Lovable or require `LOVABLE_CRON_SECRET`.

For a remote deployment, configure its scheduler to `POST` to `/api/public/hooks/pipeline-tick` with the header:

```text
Authorization: Bearer <the exact LOVABLE_CRON_SECRET value>
```

Call it on a regular interval (for example, once per minute), and set `LOVABLE_CRON_SECRET` in the server and scheduler environments. Requests without the current secret or the optional previous rotation secret are rejected. Keep the secret in scheduler/deployment configuration, not client code. Remote deployments must invoke the endpoint themselves.

The runner checkpoints AI outputs and progress in the database, uses fencing tokens for lock ownership, and retries failed stages. Persistent execution still depends on the scheduler being configured and on the hosting platform's request-duration limits. Verify the endpoint and the logs in the target deployment before relying on unattended production.

## Media generation and export limitations

Settings can load model catalogs for saved Groq, Gemini, OpenRouter, OpenAI, DeepSeek, and Mistral keys. Custom/local endpoints remain manually configurable. Catalog membership does not guarantee that a model supports every task, so select a task-compatible model and test it where available.

Image generation is authenticated, rate-limited, and stores embedded base64 image responses in Supabase Storage. Select a saved OpenRouter image model or Gemini image model in Settings; there is no Lovable image fallback. The `generated-assets` bucket is private. Scene records store an internal object reference; the workspace issues short-lived signed URLs after checking project ownership. The server never fetches arbitrary provider-returned URLs.

Voiceover generation is available from the Render tab when an OpenRouter audio-output or Gemini TTS model is selected in Settings. It queues a server-side background task, reads the saved scene narration, generates audio with the provider's preset voices, and stores it privately with the project. Apply migration `0005_generated_voiceover_audio.sql` before generating audio. Neither integration provides voice cloning.

The Render tab can also generate a 30-second instrumental soundtrack with the configured Gemini key and selected Lyria model, then loop and fade it to fit the video. This requires an enabled Gemini key in Settings and may incur provider charges. Audio polish uses local FFmpeg to reduce noise, balance voice loudness, duck music under narration, and fade the music. Optional visual polish adds subtle color/sharpness adjustments; AI motion graphics uses a configured text model to create short, scene-timed callouts. AI generation options are explicit and may incur provider charges. Each render is saved as a separate file.

The CapCut download is a ZIP bundle of scripts, storyboard data, prompts, metadata, QC output, captions, and available stored images. It is **not a native CapCut project file**. Voiceover audio is not packaged in the ZIP. Scene timing is estimated from narration length; accurate audio-synchronised captions require transcription. Automated fact-checking is currently source-triage and does not browse the web or independently verify sources. Review flagged claims before publishing.

The evidence-and-rights foundation adds review-only source snapshot, claim-evidence, media asset, rights, and publishing-blocker records. It does not make external research or media downloads automatic. Review these records and their blockers before publishing.

## Security notes

- Keep `.env` and all deployment secrets private. `.gitignore` excludes local environment files; `.env.example` contains placeholders only.
- Do not grant browser clients access to the Supabase service-role key.
- The `generated-assets` bucket is private. The application returns short-lived signed image URLs only after checking project access; do not make this bucket public unless you intentionally want all generated images to be anonymously readable.
- Apply migrations to a staging Supabase project and verify auth, scheduler authentication, image generation, resume-after-failure, and archive downloads before production rollout.

## Lovable

This application was initially built with [Lovable](https://lovable.dev). Continue in the existing project rather than rebuilding the application from scratch.


## Free-first AI and short-form production

The AI provider router tries configured free-tier Gemini and OpenRouter providers first, then an optional Ollama model. Paid OpenAI/Lovable fallbacks are disabled unless `AI_ALLOW_PAID_FALLBACK=true` is explicitly set. Configure `OLLAMA_BASE_URL` and `OLLAMA_MODEL` to enable a local fallback; see `AI_PROVIDERS_AND_SHORTS.md` for the setup and hosting caveats. Free hosted providers still have quotas.

Every long-form production pipeline now creates three short-form video packages from the completed script. The project workspace has a **Shorts** tab with individual script, metadata, and image-prompt downloads. The CapCut ZIP includes each short's script, scene prompts, captions, metadata, and JSON package. Apply the new migration `drizzle/migrations/0003_short_form_pipeline.sql` after the existing migrations so short packages are invalidated when the long-form script changes.
