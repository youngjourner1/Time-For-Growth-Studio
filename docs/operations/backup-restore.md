# Supabase Backup and Restore Runbook

This runbook is a deployment prerequisite, not evidence that a backup or restore has been performed.

## Before a schema change

1. Confirm the exact Supabase project and environment in the deployment console.
2. Pause scheduled pipeline/calendar ticks and any local worker that can write to the project.
3. Create and verify a database backup using the project's supported Supabase backup/export mechanism. Keep the backup outside the application repository and restrict access to it.
4. Back up the private `generated-assets` Storage bucket separately; database backups do not contain the stored object bytes. Preserve object paths and access controls.
5. Record the migration versions, backup timestamp, and storage export location in the operator's secure change record.
6. Apply migrations to a staging project first and run the focused integration checks before production.

## Restore rehearsal

1. Restore the database backup into an isolated Supabase project; never rehearse against production.
2. Restore the private Storage objects while preserving paths and privacy settings.
3. Verify representative users, project ownership/RLS, source and claim links, asset checksums, render manifests, publish attempts, and durable job states.
4. Run a draft research-to-render flow and confirm scheduled workers can resume from persisted state.
5. Verify the configured encryption keys are available from secret management. If `USER_SECRETS_ENCRYPTION_KEY` was lost, saved user keys must be re-entered.
6. Document discrepancies and repeat the rehearsal until project records and referenced private assets are usable together.

## Rollback

- Stop workers before restoring a database or storage snapshot.
- Restore the matching database and storage backup pair; do not restore only one side when manifests reference stored objects.
- Re-run ownership, checksum, worker, and private-storage checks before resuming scheduled work.
- Do not roll back by deleting migrations or rewriting published Git history.
