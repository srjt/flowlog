#!/usr/bin/env python3
"""PreToolUse guard: keeps publishing, spending and production changes with the owner.

  NEVER  -> denied for everyone
  OWNER  -> denied inside a subagent, a permission prompt in the main session

It reads command text, so it stops mistakes, not a determined bypass: a command
hidden inside a script file is not seen. Tests: python3 .claude/hooks/test_guard.py
Settings use onFailure "block", so if this file crashes, shell commands stop.
"""
import json
import re
import shlex
import sys

NEVER, OWNER = "never", "owner"
SHELLS = {"bash", "sh", "zsh", "dash"}
KEYWORDS = {"if", "then", "else", "elif", "do", "while", "until", "!", "{", "time"}
WRAPPERS = {"env", "sudo", "command", "exec", "nohup", "caffeinate", "xargs",
            "timeout", "gtimeout", "nice", "builtin", "arch", "stdbuf"}
RUNNERS = {"npx", "bunx", "pnpx"}
MAX_DEPTH = 6


def base(token):
    """'/a/b/eas-cli@latest' -> 'eas-cli'."""
    return re.sub(r"(?<=.)@[^/]*$", "", token.rsplit("/", 1)[-1])


def strip_heredocs(text):
    """Drop heredoc bodies (commit messages, PR text) unless a shell runs them."""
    out, lines, i = [], text.split("\n"), 0
    while i < len(lines):
        line = lines[i]
        out.append(line)
        i += 1
        for m in re.finditer(r"<<-?\s*(['\"]?)([A-Za-z_]\w*)\1", line):
            body = []
            while i < len(lines) and lines[i].strip() != m.group(2):
                body.append(lines[i])
                i += 1
            i += 1
            if re.search(r"(^|[\s;|&/])(bash|sh|zsh|dash)\b", line):
                out.extend(body)
    return "\n".join(out)


def segments(text):
    """Split a command line into lists of words, one per simple command."""
    lex = shlex.shlex(text, posix=True, punctuation_chars=";&|()<>\n")
    lex.whitespace, lex.whitespace_split, lex.commenters = " \t\r", True, ""
    seg = []
    for tok in lex:
        if tok and set(tok) <= set(";&|()\n"):
            if seg:
                yield seg
            seg = []
        else:
            seg.append(tok)
    if seg:
        yield seg


def unwrap(words):
    """Remove env assignments, shell keywords and wrappers before the program."""
    words = list(words)
    while words:
        w = words[0]
        if re.match(r"^[A-Za-z_]\w*\+?=", w) or w in KEYWORDS:
            words.pop(0)
        elif base(w) in WRAPPERS:
            words.pop(0)
            while words and (words[0].startswith("-") or re.match(r"^\d+[smhd]?$", words[0])):
                words.pop(0)
        else:
            break
    if words and base(words[0]) in RUNNERS:
        words.pop(0)
        while words and words[0].startswith("-"):
            flag = words.pop(0)
            if flag in ("-p", "--package") and words:
                words.pop(0)
    elif len(words) > 2 and base(words[0]) in ("npm", "pnpm", "yarn") and words[1] in ("exec", "x", "dlx"):
        words = [w for w in words[2:] if w not in ("--", "-y", "--yes")]
    return words


def drop_globals(args, with_value):
    """Skip global options so args[0] is the subcommand."""
    args = list(args)
    while args and args[0].startswith("-"):
        if args.pop(0) in with_value and args:
            args.pop(0)
    return args


def short_has(args, letter):
    return any(re.match(r"^-[A-Za-z]+$", a) and letter in a for a in args)


def check_git(args):
    args = drop_globals(args, {"-C", "-c", "--git-dir", "--work-tree", "--namespace"})
    if not args:
        return None
    sub, rest = args[0], args[1:]
    if sub in ("add", "stage"):
        everything = {"--all", "--no-ignore-removal", ".", "./", ":/", "*", ":/*"}
        if short_has(rest, "A") or everything & set(rest):
            return NEVER, "Stage explicit paths. This repo is public and adding everything has leaked files before."
    if sub == "push":
        if (short_has(rest, "f") or "--mirror" in rest
                or any(a.startswith("--force") for a in rest)
                or any(a.startswith("+") for a in rest)):
            return NEVER, "Force-push is not allowed."
        return OWNER, "git push publishes to a public repo."
    return None


GH_READ = {"view", "list", "status", "diff", "checks", "watch", "download", "clone", "checkout"}


def check_gh(args, agent):
    args = drop_globals(args, {"-R", "--repo", "--hostname"})
    if not args:
        return None
    if args[0] == "api":
        method, body = None, False
        for i, a in enumerate(args):
            if a in ("-X", "--method") and i + 1 < len(args):
                method = args[i + 1]
            elif a.startswith("-X") and len(a) > 2:
                method = a[2:].lstrip("=")
            elif a.startswith("--method="):
                method = a.split("=", 1)[1]
            elif re.match(r"^(-f|-F|--field|--raw-field|--input)", a):
                body = True
        if "graphql" in args:
            changes = bool(re.search(r"\bmutation\b", " ".join(args))) or any("@" in a or a.startswith("--input") for a in args)
        else:
            changes = (method or ("POST" if body else "GET")).upper() not in ("GET", "HEAD")
        return (OWNER, "This gh api call changes something on GitHub.") if changes else None
    group, rest = args[0], drop_globals(args[1:], {"-R", "--repo"})
    verb = rest[0] if rest else ""
    if (group, verb) in {("pr", "merge"), ("workflow", "run"), ("run", "rerun")}:
        return OWNER, "gh %s %s changes the shared project." % (group, verb)
    if group in ("repo", "secret", "variable", "release", "ruleset") and verb and verb not in GH_READ | {"check", "set-default"}:
        return OWNER, "gh %s %s changes the shared project." % (group, verb)
    if agent and group in ("pr", "issue", "gist", "label", "project") and verb and verb not in GH_READ:
        return OWNER, "Agents don't post to GitHub; report back instead."
    return None


def check_eas(args):
    args = [a for a in args]
    sub = next((a for a in args if not a.startswith("-")), "")
    if not sub or "--help" in args or "-h" in args:
        return None
    if sub == "build":
        if "--local" in args and not any(a.startswith("--auto-submit") for a in args):
            return None
        return OWNER, "Cloud builds use the metered EAS quota. Use --local."
    if sub in ("whoami", "diagnostics", "config", "help") or re.search(r":(list|view|compare|generate|inspect|version:get)$", sub):
        return None
    return OWNER, "eas %s changes builds, updates or credentials." % sub


def check_supabase(args):
    args = drop_globals(args, {"--workdir", "--profile", "--network-id"})
    if not args or "--help" in args:
        return None
    group, verb = args[0], next((a for a in args[1:] if not a.startswith("-")), "")
    remote = "--linked" in args or any(a.startswith(("--db-url", "--project-ref")) for a in args)
    if group in ("status", "start", "stop", "init", "help", "gen", "inspect", "test", "services"):
        return None
    if verb in ("list", "serve", "new", "download", "diff", "lint", "dump", "start"):
        return None
    if verb in ("reset", "up") and not remote:
        return None
    if verb == "push" and "--dry-run" in args:
        return None
    return OWNER, "supabase %s %s can change production." % (group, verb)


def check_wrangler(args):
    words = [a for a in args if not a.startswith("-")]
    if not words or "--help" in args or "--dry-run" in args:
        return None
    if words[0] in ("whoami", "dev", "tail", "types", "docs") or "list" in words or words[:2] == ["pages", "dev"]:
        return None
    return OWNER, "wrangler %s can change the live site." % " ".join(words[:2])


PAID = r"(^|/)(mining/(mine|mine-series|enrich|publish|publish-cli)|judge/(judge|run|opine)|replay/replay|diagnose-gemini|experiments/(?:grounding-abc|prompt-ab|grip-check)|(?:grounding-abc|prompt-ab|grip-check)/run)\.(sh|ts)$"


def check_script(words):
    """Scripts can be run directly, or as an argument to bash / node."""
    runs = [words[0]] if words else []
    if words and base(words[0]) in SHELLS | {"node", "source", ".", "tsx", "deno"}:
        runs += [w for w in words[1:] if not w.startswith("-")][:2]
    for w in runs:
        if base(w) == "restore-gemini.sh" and "--dry-run" not in words:
            return NEVER, "This deletes live coaching records. Run it with --dry-run."
        if re.search(PAID, w) or (w.startswith("./") and re.search(PAID, "mining/" + w[2:])):
            if re.search(r"opine\.|grounding-abc|prompt-ab|grip-check", w) and "--go" not in words:
                return None
            if {"--dry-run", "--list-models", "--which-store"} & set(words) or re.search(r"--provider[ =]ollama", " ".join(words)):
                return None
            return OWNER, "This script spends AI credit or writes to the live store."
    return None


def inner_commands(words, text):
    """Commands hidden in bash -c, eval, $(...) and backticks."""
    if words and base(words[0]) in SHELLS:
        for i, w in enumerate(words[1:], 1):
            if re.match(r"^-[a-z]*c$", w) and i + 1 < len(words):
                yield words[i + 1]
                break
    if words and words[0] == "eval":
        yield " ".join(words[1:])
    for tok in words:
        for m in re.finditer(r"\$\((.*)\)|`([^`]*)`", tok, re.S):
            yield m.group(1) or m.group(2) or ""


def check_words(words, agent):
    if not words:
        return None
    name, args = base(words[0]), words[1:]
    if name == "git":
        return check_git(args)
    if name == "gh":
        return check_gh(args, agent)
    if name in ("eas", "eas-cli"):
        return check_eas(args)
    if name == "supabase":
        return check_supabase(args)
    if name == "wrangler":
        return check_wrangler(args)
    if name in ("npm", "yarn", "pnpm") and args[:1] == ["publish"]:
        return OWNER, "This publishes a package."
    if name == "find" and "-exec" in words:
        return check_words(unwrap(words[words.index("-exec") + 1:]), agent)
    return check_script(words)


FALLBACK = [
    (NEVER, r"\bgit\b[^;&|\n]*\badd\s+(-A|--all|\.)(\s|$)"),
    (NEVER, r"\bgit\b[^;&|\n]*\bpush\b[^;&|\n]*(\s-f\b|--force|--mirror|\s\+)"),
    (OWNER, r"\bgit\b[^;&|\n]*\bpush\b|\bgh\s+pr\s+merge\b|\beas(-cli)?(@\S+)?\s+(build|submit|update)\b"
            r"|\bsupabase\s+(db|functions|secrets)\b|\bwrangler\b|restore-gemini"),
]


def check(text, agent=False, depth=0):
    """Return the strictest (level, reason) found, or None."""
    found = []
    text = strip_heredocs(text.replace("\\\n", " "))
    text = "\n".join(l for l in text.split("\n") if not l.lstrip().startswith("#"))
    try:
        for seg in segments(text):
            words = unwrap(seg)
            found.append(check_words(words, agent))
            if depth < MAX_DEPTH:
                for inner in inner_commands(words, text):
                    found.append(check(inner, agent, depth + 1))
    except ValueError:  # unbalanced quotes: fall back to a plain text search
        for level, pattern in FALLBACK:
            if re.search(pattern, text):
                found.append((level, "Couldn't parse this command safely, and it mentions a guarded action."))
    found = [f for f in found if f]
    return next((f for f in found if f[0] == NEVER), found[0] if found else None)


def decide(event):
    command = (event.get("tool_input") or {}).get("command") or ""
    agent = bool(event.get("agent_id"))
    hit = check(command, agent)
    if not hit:
        return None
    level, reason = hit
    if level == NEVER:
        return "deny", reason
    if agent:
        return "deny", reason + " Only the owner approves this: stop and report the exact command."
    return "ask", reason + " Needs the owner's approval."


if __name__ == "__main__":
    result = decide(json.load(sys.stdin))
    if result:
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": result[0],
            "permissionDecisionReason": result[1],
        }}))
