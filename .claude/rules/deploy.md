---
paths:
  - "deploy/**"
---
# Deploy rules (bash + Python; runs on the Linux server)
- `*.sh` files must be LF. `.gitattributes` enforces it; CRLF breaks them on Linux.
- Python tests need Linux: in WSL run `python3 -m unittest discover deploy/tests`. Also run `bash deploy/tests/autoupdate-checks.test.sh` and `bash -n deploy/*.sh`. Quick path: `node scripts/check.mjs`.
- Branch mapping: the webhook maps `main` to the Dev update unit and `stable` to production. `test` is not wired into CI or the webhook; wiring it needs separate owner authorization.
- Auto-update deploys only commits whose GitHub checks all passed (`check_result()`). The webhook only starts the update sooner; do not weaken that rule.
- Do not change deploy scripts, units, the webhook or CI workflows without the owner's explicit OK. Do not touch the server.
- Backups made by the auto-update go to `backups/` (git-ignored, never read or commit).
- `--force` pushes and history rewrites on `test`, `main` or `stable` are forbidden.
