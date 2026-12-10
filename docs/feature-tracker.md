# Feature tracker

`docs/feature-tracker.csv` is the canonical tracker for the Endpoint Jobs quality pass. It is plain CSV and opens in Excel or Google Sheets. Do not add a second tracker.

## Columns

| Column | Meaning |
| --- | --- |
| `id` | Stable story id, such as `AUTH-01`. Do not renumber a story once it exists. |
| `area` | Product area, such as Home, Auth, or Account. |
| `feature` | Short name of the user-facing feature. |
| `user_story` | `As a … I want … so that …` |
| `expected_behavior` | Concrete acceptance criteria taken from the code. Multiple criteria are separated with ` \| `. |
| `source_files` | Files that implement or define the behavior, separated with `; `. |
| `existing_tests` | Tests or audit scripts that already exercise the behavior. Empty when none do. |
| `status` | `pass`, `fail`, `fixed`, `retest-pass`, `untested`, or `untested-needs-signed-in`. |
| `last_tested` | Date the story was last exercised. |
| `test_result` | `Pass` when this pass confirmed the story. Empty when it was not run. |
| `errors_found` | Failures seen while testing. Empty when the run passed or was left untested with the reason in `notes`. |
| `fix_pr` | Pull request that fixes a failure, when there is one. |
| `notes` | Limits, owner reports, and where a related story carries the rest of the behavior. |
| `fix_commit` | Commit that fixes a failure found in this pass, when there is one. |

## Status values

- **pass** — this pass confirmed the acceptance criteria.
- **fail** — this pass saw a result that does not match the acceptance criteria.
- **fixed** — a failure from this pass has a fix that is not retested yet.
- **retest-pass** — a failure from this pass was fixed and confirmed again.
- **untested** — this pass did not run the story. The reason is in `notes`.
- **untested-needs-signed-in** — the story needs a real signed-in session. This pass did not create one and did not use production credentials.
