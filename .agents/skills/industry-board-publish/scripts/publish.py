#!/usr/bin/env python3
"""Safe rebuild, validation, and GitHub publish helper for industry-board.

Guarantees:
1. Fetches origin/main and extracts its latest live production JSON so daily 10:00
   auto-refreshed data is never lost or overwritten.
2. Verifies template.html guardrails (DOCTYPE, daily_refresh markers, offline CSS).
3. Rebuilds index.html via src/daily_refresh.py.
4. Verifies compiled JS syntax via macOS jsc (if available) and runs Python unit tests.
5. Commits and pushes cleanly to origin main (unless --dry-run or --no-push).
"""
import argparse
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

AUTHOR_NAME = "yichu-zql"
AUTHOR_EMAIL = "zql2813055575@gmail.com"
JSC_PATH = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"


def run(cmd, cwd, check=True, capture=True):
    return subprocess.run(cmd, cwd=str(cwd), check=check, capture_output=capture, text=True)


def check_template(tpl_text: str):
    assert tpl_text.startswith("<!DOCTYPE html>"), "src/template.html must start with <!DOCTYPE html> (prevents dark-mode table quirks)"
    assert '<script id="data" type="application/json">null</script>' in tpl_text, "Missing daily_refresh data marker"
    assert "/* PLATFORM_DAILY_UI */" in tpl_text, "Missing /* PLATFORM_DAILY_UI */ marker"
    assert "fonts.googleapis.com" not in tpl_text, "External Google Fonts link forbidden (offline CSS required)"
    assert "tailwindcss" not in tpl_text, "External Tailwind CDN forbidden (offline CSS required)"


def check_js_syntax(html_text: str):
    scripts = re.findall(r"<script>(.*?)</script>", html_text, re.S)
    assert scripts, "No inline <script> found in rebuilt index.html"
    if not pathlib.Path(JSC_PATH).exists():
        print("[WARN] macOS jsc not found; skipping JS syntax check.")
        return
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as f:
        f.write(scripts[-1])
        js_path = f.name
    try:
        res = run([JSC_PATH, "-e", f'new Function(read({js_path!r})); print("JS_SYNTAX_OK")'], cwd=".", check=False)
        if res.returncode != 0:
            raise RuntimeError(f"JS syntax check failed:\n{res.stderr}")
        print("[OK] JS syntax check passed (JS_SYNTAX_OK)")
    finally:
        pathlib.Path(js_path).unlink(missing_ok=True)


def run_unit_tests(root: pathlib.Path):
    src_dir = str(root / "src")
    if src_dir not in sys.path:
        sys.path.insert(0, src_dir)
    suite = unittest.defaultTestLoader.discover(str(root / "tests"), pattern="test_platform_*.py")
    runner = unittest.TextTestRunner(verbosity=1)
    result = runner.run(suite)
    if not result.wasSuccessful():
        raise RuntimeError("Python unit tests failed.")
    print(f"[OK] Unit tests passed ({result.testsRun} tests)")


def main():
    parser = argparse.ArgumentParser(description="Safe rebuild & publish for industry-board")
    parser.add_argument("--dry-run", action="store_true", help="Rebuild and verify only; do not git commit or push")
    parser.add_argument("--no-push", action="store_true", help="Commit locally without pushing")
    parser.add_argument("--no-fetch", action="store_true", help="Skip git fetch origin (use local index.html JSON)")
    parser.add_argument("-m", "--message", default="chore: rebuild and publish dashboard", help="Git commit message")
    args = parser.parse_args()

    root = pathlib.Path(__file__).resolve().parents[4]
    src = root / "src"
    sys.path.insert(0, str(src))
    import daily_refresh

    # 1. Fetch latest origin/main to protect daily 10:00 refreshed JSON data
    source_html = None
    if not args.no_fetch:
        print("[1/5] Fetching origin/main...")
        run(["git", "fetch", "origin"], cwd=root)
        res = run(["git", "show", "origin/main:index.html"], cwd=root, check=False)
        if res.returncode == 0 and res.stdout:
            source_html = res.stdout
            print("[OK] Loaded latest production JSON from origin/main:index.html")
    if source_html is None:
        source_html = (root / "index.html").read_text(encoding="utf-8")
        print("[OK] Loaded production JSON from local index.html")

    # 2. Validate template.html guardrails
    print("[2/5] Validating src/template.html guardrails...")
    tpl_text = (src / "template.html").read_text(encoding="utf-8")
    check_template(tpl_text)
    print("[OK] Template markers, DOCTYPE, and offline CSS verified")

    # 3. Extract live JSON & rebuild index.html
    print("[3/5] Rebuilding index.html with latest production data...")
    data = daily_refresh.read_data(source_html)
    cutoff = data.get("sources", {}).get("pf", {}).get("cutoff", "unknown")
    new_html = daily_refresh.render(data, src)
    (root / "index.html").write_text(new_html, encoding="utf-8")
    print(f"[OK] Rebuilt index.html ({len(new_html):,} bytes, pf cutoff: {cutoff})")

    # 4. Syntax & unit tests
    print("[4/5] Running JS syntax check and Python unit tests...")
    check_js_syntax(new_html)
    run_unit_tests(root)

    if args.dry_run:
        print("[DONE] DRY_RUN_OK — ready to publish.")
        return

    # 5. Sync with origin/main if ahead, then commit and push
    print("[5/5] Committing and pushing to origin/main...")
    if not args.no_fetch:
        behind = run(["git", "rev-list", "--count", "HEAD..origin/main"], cwd=root).stdout.strip()
        if behind and int(behind) > 0:
            print(f"[INFO] origin/main is ahead by {behind} commit(s); rebasing...")
            # Stash rebuilt index.html & local edits safely, rebase, then re-render cleanly
            saved_tpl = (src / "template.html").read_text(encoding="utf-8")
            saved_pf = (src / "platform_daily_ui.js").read_text(encoding="utf-8")
            run(["git", "reset", "--hard", "origin/main"], cwd=root)
            (src / "template.html").write_text(saved_tpl, encoding="utf-8")
            (src / "platform_daily_ui.js").write_text(saved_pf, encoding="utf-8")
            fresh_data = daily_refresh.read_data((root / "index.html").read_text(encoding="utf-8"))
            (root / "index.html").write_text(daily_refresh.render(fresh_data, src), encoding="utf-8")

    run(["git", "add", "index.html", "src/template.html", "src/platform_daily_ui.js"], cwd=root)
    status = run(["git", "status", "--porcelain"], cwd=root).stdout.strip()
    if not status:
        print("[DONE] No changes to commit.")
        return

    run(
        ["git", "-c", f"user.name={AUTHOR_NAME}", "-c", f"user.email={AUTHOR_EMAIL}", "commit", "-m", args.message],
        cwd=root,
    )
    if not args.no_push:
        run(["git", "push", "origin", "main"], cwd=root)
        print("[DONE] Published successfully to https://yichu-zql.github.io/industry-board/")
    else:
        print("[DONE] Committed locally (--no-push).")


if __name__ == "__main__":
    main()
