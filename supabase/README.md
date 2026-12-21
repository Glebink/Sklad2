# Supabase migration history

This directory was introduced after the project already had a live Supabase schema.

## Current state

- Project: `okgzagezzeeglkyrwbzv`
- A read-only inspection on 2026-12-22 returned 68 migration records from Supabase.
- `migration-ledger.json` records the versions and names returned by Supabase.
- The migration listing endpoint did not provide SQL bodies. Therefore this ledger is **not** a replayable migration history and must not be used to initialize or alter a database.

## Safe adoption procedure

1. Obtain a schema-only dump of the live project, including extensions, schemas, tables, sequences, views, functions, triggers, grants, RLS policies and Storage policies.
2. Compare the dump with the live database and the SQL bodies for the existing migration versions.
3. Recover the original SQL files from the original operator's migration workspace or backup, if available.
4. Create a reviewed baseline only after confirming it reproduces the current schema. Preserve existing function definitions and all current grants/policies exactly.
5. For every future change, add a new timestamped SQL file here and apply it through a reviewed deployment process.
6. Never run the baseline against the production project as a new migration. It is for a fresh environment only after explicit verification.

## Important constraint

No database objects, data, RLS policies, grants, function privileges, Storage policies or Auth settings were changed while preparing this documentation.
