# Time For Growth Hub

Time For Growth Hub is a React/TanStack application with a Supabase-backed AI video-production workflow. It keeps the existing project/channel UI and builds scripts, fact-check triage, scene storyboards, image prompts, captions, YouTube metadata, quality reports, and export archives.

## Requirements

- Node.js 22 or newer and npm
- A Supabase project with Auth and PostgreSQL enabled
- At least one server-side writing AI key (Gemini, OpenAI, OpenRouter, or Lovable AI)
- A Lovable AI key for image generation
- A configured scheduler that calls the secured background-tick endpoint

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

See [`.env.example`](./.env.example) for the variable names. `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and their `VITE_` counterparts point to the same Supabase project. `SUPABASE_SERVICE_ROLE_KEY` is privileged and must exist only in server-side deployment secrets. `LOVABLE_CRON_SECRET` must be a long random value. Provider keys are optional individually, but at least one writing provider must be configured. `LOVABLE_API_KEY` is required for image generation. Never expose provider keys or the service-role key through `VITE_` variables.

## Database setup

Apply the numbered SQL migrations in `drizzle/migrations` to the same Supabase project, in numeric order, including `0002_pipeline_security_reliability.sql`. Back up production data before applying schema changes. Migration `0002` adds fenced background-job locks, persistent rate limiting, AI-output checkpoints, a unique caption constraint, and the `generated-assets` Storage bucket. It assumes migrations `0000` and `0001` have already run.

The application uses Supabase SQL migrations as its deployment source of truth. `drizzle/schema.ts` is not a complete representation of the production schema, so do not run `drizzle-kit generate` against it to modify production tables. `LOVABLE_DB_MIGRATION_URL` is only for migration tooling where applicable.

## Background processing

Configure your deployment scheduler to `POST` to `/api/public/hooks/pipeline-tick` with the header:

```text
Authorization: Bearer <the exact LOVABLE_CRON_SECRET value>
```

Call it on a regular interval (for example, once per minute). Requests without the current secret or the optional previous rotation secret are rejected. Keep the secret in scheduler/deployment configuration, not client code. The endpoint is not self-scheduling; the deployed platform must invoke it.

The runner checkpoints AI outputs and progress in the database, uses fencing tokens for lock ownership, and retries failed stages. Persistent execution still depends on the scheduler being configured and on the hosting platform's request-duration limits. Verify the endpoint and the logs in the target deployment before relying on unattended production.

## Media generation and export limitations

Image generation is authenticated, rate-limited, and stores base64 image responses in Supabase Storage. It uses the Lovable AI Gateway Images API with `openai/gpt-image-2`; image requests are made only when you explicitly trigger scene or thumbnail generation. Its first run requires the `0002` migration, Storage access, and `LOVABLE_API_KEY`. The `generated-assets` bucket is private. Scene records store an internal object reference; the workspace issues short-lived signed URLs after checking project ownership. The server never fetches arbitrary provider-returned URLs, avoiding an SSRF proxy. The gateway model currently returns standard landscape/portrait canvases rather than a guaranteed exact 16:9 or 9:16 pixel ratio.

The CapCut download is a ZIP bundle of scripts, storyboard data, prompts, metadata, QC output, captions, and available stored images. It is **not a native CapCut project file**. Scene timing is estimated from narration length; accurate audio-synchronised captions require an actual voiceover/transcription step. Automated fact-checking is currently source-triage and does not browse the web or independently verify sources. Review flagged claims before publishing.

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
