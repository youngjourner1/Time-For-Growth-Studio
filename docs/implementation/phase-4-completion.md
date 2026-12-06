# Phase 4 Completion — Media Rights and Assets

## Delivered

- Added Openverse and Wikimedia Commons image-search adapters that retain source, creator, license, attribution, and commercial-use hints. Results are ranked as discovery leads only; no result is treated as approved.
- Added authenticated project media inventory, source details, scene-usage and attribution previews, rights-blocker explanations, and a human rights-review form in Sources & Rights.
- Added authenticated multipart image ingestion at `/api/media-upload`. It checks project and scene ownership, enforces a 50 MB limit, validates image signatures, stores images in the private `generated-assets` bucket, records SHA-256 identity, persists source metadata, and links assets to scenes.
- Uploads from a selected scene are used by the existing renderer through project-scoped private storage references. The rendering route no longer fetches arbitrary image URLs.
- Rights approval remains fail-closed. The approval trigger verifies the authenticated reviewer, explicit commercial and modification permission, platform and territory scope, evidence, attribution, consent, and applicable music/AI-provider terms.

## Changed surface

- Migration: `drizzle/migrations/0011_asset_ingestion_and_rights_review.sql` (not applied).
- Route: `/api/media-upload`.
- Server functions: `searchProjectMedia`, `listProjectMediaAssets`, and `reviewMediaAssetRights`.
- UI: project Sources & Rights media panel.
- Tests: `tests/media-rights.test.ts`.

## Validation

- `npm run typecheck`: passed.
- `npm test`: 67 tests passed at Phase 4 completion.
- Focused ESLint on new media modules: passed.
- `git diff --check`: passed.
- Production build and live Supabase integration were not run for this phase.

## Manual verification after migration deployment

1. Apply migrations `0007` through `0011` to a backed-up staging database.
2. Search both providers and confirm results link to the original source pages.
3. Upload a user-owned image and an image with provider metadata; verify both are private, checksummed, and still unapproved.
4. Link an image to a scene, render a draft, and confirm the scene uses the private stored image.
5. Attempt rights approval with unknown, expired, noncommercial, or incomplete terms and confirm it is rejected.
6. Approve only a fully evidenced asset and verify the publishing gate reflects the decision.

## Limitations

- Initial discovery is limited to Openverse and Wikimedia Commons; Internet Archive and configured stock/AI-video providers are not integrated.
- Discovery is user-directed, and the user obtains and uploads the source file. The server does not download candidate URLs.
- This first ingestion path accepts image assets only. It does not automatically resolve every storyboard request or select fallback media.
- Near-duplicate detection is exact SHA-256 matching; perceptual similarity is not implemented.
- Database/RLS behavior has only been statically verified; no live migration or staging integration test has run.
- This phase reduces rights/provenance risk but cannot guarantee license accuracy, monetization, or channel growth.

## Outstanding prerequisite

Before any migration is applied, confirm the exact Supabase project and a completed backup. No migration has been applied.
