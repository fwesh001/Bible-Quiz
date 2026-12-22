# PENDING TASKS

Snapshot: 2026-12-22. All nine prior PRs merged. Do not redo completed phases.

## P1 — Production verification
- [ ] Confirm current Render build matches main and database-backed features operate safely. Production DB is still unverified despite passing local tests.
- [ ] Check public gameplay on mobile/desktop: normal round, daily challenge, bookmark persistence, missed-question review, Study Mode and mute preference.
- [ ] Verify signed-in editorial access and anonymous denial; check report/submission-to-moderation using staging fixture or approved synthetic record, not real records. No unapproved production writes/deletions.
