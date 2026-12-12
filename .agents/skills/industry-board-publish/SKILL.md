---
name: industry-board-publish
description: >-
  Safely rebuild, validate, and publish the industry-board GitHub Pages dashboard
  (https://yichu-zql.github.io/industry-board/) without overwriting the daily 10:00
  auto-refreshed production data. Use when the user asks to publish, deploy, push,
  or release changes to GitHub for industry-board.
---

# Industry Board Safe Publish

One-command workflow to rebuild `index.html` with the latest live production JSON from `origin/main`, run syntax/unit checks, and push to GitHub Pages.

## Steps

1. **Dry-run verification first** (rebuilds `index.html` using `origin/main`'s latest live JSON, checks `<!DOCTYPE html>`, `daily_refresh.py` markers, offline CSS, JS syntax via `jsc`, and Python unit tests without committing):
   ```bash
   python3 .agents/skills/industry-board-publish/scripts/publish.py --dry-run
   ```
   See [publish.py](./scripts/publish.py).

2. **Commit and push to `origin main`** (only after dry-run passes):
   ```bash
   python3 .agents/skills/industry-board-publish/scripts/publish.py --message "feat: <concise change summary>"
   ```

3. **Report result**: confirm the commit hash, test pass summary, and live URL (`https://yichu-zql.github.io/industry-board/`).
