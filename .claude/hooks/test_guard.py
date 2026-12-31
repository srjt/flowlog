#!/usr/bin/env python3
"""Tests for guard.py. Runs no real command: python3 .claude/hooks/test_guard.py"""
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from guard import decide  # noqa: E402

# (command, main session, subagent)   None = no opinion, normal permissions apply
CASES = [
    # Never
    ("git add -A", "deny", "deny"),
    ("git add .", "deny", "deny"),
    ("git -C /x add --all", "deny", "deny"),
    ("git add -Av && git commit -m x", "deny", "deny"),
    ("git push --force", "deny", "deny"),
    ("git push -uf origin x", "deny", "deny"),
    ("git push --force-with-lease origin x", "deny", "deny"),
    ("git push origin +x", "deny", "deny"),
    ("~/flowlog-backups/20260901-1554/restore-gemini.sh", "deny", "deny"),
    ("bash ~/b/restore-gemini.sh", "deny", "deny"),
    ("echo ok; git status && git add .", "deny", "deny"),
    ("git push && git add .", "deny", "deny"),
    # Owner only
    ("git push", "ask", "deny"),
    ("cd app && git push -u origin feat/x", "ask", "deny"),
    ("git status\ngit push", "ask", "deny"),
    ("GIT_SSH=x git push", "ask", "deny"),
    ("bash -c 'git push'", "ask", "deny"),
    ('echo "$(git push)"', "ask", "deny"),
    ("if true; then git push; fi", "ask", "deny"),
    ("timeout 60 git push", "ask", "deny"),
    ("bash <<'EOF'\ngit push\nEOF", "ask", "deny"),
    ("echo it's fine; git push", "ask", "deny"),
    ("gh pr merge 1 --squash", "ask", "deny"),
    ("gh api -X DELETE repos/a/b", "ask", "deny"),
    ("gh api repos/a/b/issues -f title=x", "ask", "deny"),
    ("gh api graphql -f query='mutation { x }'", "ask", "deny"),
    ("gh repo edit --visibility private", "ask", "deny"),
    ("npx eas-cli build --platform ios --profile testflight", "ask", "deny"),
    ("npx --yes eas-cli@latest build -p ios --auto-submit", "ask", "deny"),
    ("npx eas-cli build --local --auto-submit", "ask", "deny"),
    ("npx eas-cli submit -p ios", "ask", "deny"),
    ("npx eas-cli@latest update --channel testflight", "ask", "deny"),
    ("npx supabase db push", "ask", "deny"),
    ("npx supabase functions deploy process-session", "ask", "deny"),
    ("supabase secrets set A=b", "ask", "deny"),
    ("supabase db reset --linked", "ask", "deny"),
    ("npm run deploy:web && npx wrangler pages deploy dist --project-name=flowlog", "ask", "deny"),
    ("scripts/mining/mine-series.sh ~/x --instructor Y", "ask", "deny"),
    ("node scripts/mining/mine.ts vol.txt", "ask", "deny"),
    ("scripts/mining/publish.sh", "ask", "deny"),
    ("scripts/judge/opine.sh --go", "ask", "deny"),
    ("scripts/replay/replay.sh --limit 5", "ask", "deny"),
    ("scripts/experiments/grounding-abc.sh --go", "ask", "deny"),
    ("scripts/experiments/grip-check.sh --go", "ask", "deny"),
    ("node scripts/experiments/grip-check/run.ts --go", "ask", "deny"),
    ("scripts/experiments/prompt-ab.sh --go", "ask", "deny"),
    ("node scripts/experiments/prompt-ab/run.ts --go", "ask", "deny"),
    # Agents only: posting to GitHub
    ("gh pr comment 157 --body hi", None, "deny"),
    ("gh pr create --draft --title x", None, "deny"),
    ("gh issue close 3", None, "deny"),
    # Allowed
    ("git add src/a.ts .claude/settings.json", None, None),
    ("git add ./src/a.ts", None, None),
    ("git commit -m 'explain git push and git add .'", None, None),
    ("git commit -F - <<'EOF'\nDon't git push\ngit add .\nEOF", None, None),
    ("git log --oneline | grep push", None, None),
    ("grep -rn 'eas build' docs", None, None),
    ("gh pr view 157 --comments", None, None),
    ("gh pr diff 157", None, None),
    ("gh api repos/a/b/pulls", None, None),
    ("gh api -X GET search/issues -f q=x", None, None),
    ("npx eas-cli build --platform ios --profile testflight --local", None, None),
    ("npx eas-cli@latest build:list --platform ios --limit 1", None, None),
    ("npx eas-cli fingerprint:compare --build-id x", None, None),
    ("npx supabase migration list", None, None),
    ("npx supabase db reset", None, None),
    ("npx wrangler pages dev dist", None, None),
    ("~/b/restore-gemini.sh --dry-run", None, None),
    ("cat ~/b/restore-gemini.sh", None, None),
    ("scripts/mining/mine-series.sh ~/x --instructor Y --dry-run", None, None),
    ("scripts/mining/publish.sh --which-store", None, None),
    ("scripts/judge/opine.sh", None, None),
    ("scripts/experiments/grounding-abc.sh", None, None),
    ("scripts/experiments/grip-check.sh", None, None),
    ("scripts/experiments/prompt-ab.sh", None, None),
    ("npm test && npm run typecheck && npm run lint && npx expo export", None, None),
    ("npx npm@10.8.2 ci", None, None),
    ("", None, None),
]


def main():
    failed = 0
    for command, main_want, agent_want in CASES:
        for want, extra in ((main_want, {}), (agent_want, {"agent_id": "a1"})):
            got = decide({"tool_input": {"command": command}, **extra})
            got = got[0] if got else None
            if got != want:
                failed += 1
                print("FAIL %-6s want %s got %s: %r" % ("agent" if extra else "main", want, got, command))
    # The script itself: valid JSON out, and a non-zero exit on bad input.
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "guard.py")
    run = lambda text: subprocess.run([sys.executable, script], input=text, capture_output=True, text=True)
    out = json.loads(run(json.dumps({"tool_input": {"command": "git push"}})).stdout)
    if out["hookSpecificOutput"]["permissionDecision"] != "ask" or run("not json").returncode == 0:
        failed += 1
        print("FAIL script output")
    print("%d checks, %d failed" % (len(CASES) * 2 + 1, failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
