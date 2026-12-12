---
description: Guardrails and architecture rules for the industry-board dashboard repository.
---

# Industry Board Guardrails

## 1. Daily Auto-Refresh Compatibility (CRITICAL)
- `src/daily_refresh.py` runs daily at 10:00 Beijing time. NEVER remove or alter these two exact markers in `src/template.html`:
  1. `<script id="data" type="application/json">null</script>`
  2. `/* PLATFORM_DAILY_UI */`
- NEVER overwrite live production JSON with demo data. Always rebuild `index.html` via `src/daily_refresh.py` using the latest `origin/main` JSON (use the `industry-board-publish` skill).
- Preserve all unit-tested function signatures in `src/platform_daily_ui.js` (`pfSelection`, `pfComparison`, `pfDayRows`, `pfRange`, `pfPrior`, `pfDates`, `pfProductRank`, `pfSeriesRank`, `pfSeriesKey`, `pfTrendData`).

## 2. Data & Caliber Rules
- **No partial-month extrapolation**: Follow `DAILY_UPDATE.md`; never extrapolate incomplete months into official total GMV numbers.
- **Exact own-brand matching (`Ulike`)**: Match `name.trim().toLowerCase() === 'ulike'` strictly — NEVER substring match (live data contains `Huawulike`).
  - Highlight `Ulike` in multi-brand rankings (with a pinned bottom anchor row when outside TOP20).
  - Keep single-brand product tables in clean neutral styling (do not paint the whole table red when viewing `Ulike`).
- **Concrete series & new product deduplication**:
  - Display real series names (`it.s`, e.g., `SE 2`, `LF03`, `HD16`); never invent category labels.
  - Deduplicate the brand new-product timeline by concrete series (`it.s`), excluding `未归类` and `2023-01` pre-existing stock; always annotate `数据来源：久谦（退后 GMV）`.

## 3. UI & CSS Standards
- **DOCTYPE & Dark Mode**: `src/template.html` MUST start with `<!DOCTYPE html>` and declare `table, td { color: var(--fg); }` to prevent Quirks Mode dark-text bugs. Dark mode primary ink uses low-glare slate (`#CBD5E1`), never harsh `#FFFFFF`.
- **100% Pure Offline CSS**: Never add external CSS/font CDNs (no Tailwind CDN, no Google Fonts).
- **Layout Discipline**: Sticky table headers (`position: sticky`), equal-height paired grids (`align-items: stretch`), single-row desktop filter bar, single unified top platform selector (`全部 / 仅天猫 / 仅抖音`), mandatory chart legends, and per-segment labels when `显示数值` is enabled on stacked bars.

## 4. Publishing Workflow
- After editing `src/template.html` or `src/platform_daily_ui.js`, ALWAYS run the `industry-board-publish` skill (`scripts/publish.py --dry-run` then `--message "..."`) to verify syntax/tests and publish safely without clobbering daily refreshed data.
