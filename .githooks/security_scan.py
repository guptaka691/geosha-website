#!/usr/bin/env python3
"""Blocks commits/pushes that could leak secrets, personal data or internal details.

Modes:
  staged            scan files staged for commit + author/committer identity
  msg <file>        scan a commit message
  push <old> <new>  scan every commit being pushed (identity, message, full tree)
  all               scan the whole working tree (manual audit)
"""
import os
import re
import subprocess
import sys

ALLOWED_FILES = re.compile(
    r"^(CNAME|LICENSE|README\.md|\.nojekyll|robots\.txt|sitemap\.xml|security\.txt|\.well-known/security\.txt"
    r"|\.githooks/[\w.-]+"
    r"|[\w./-]+\.(html|css|js|svg|png|jpe?g|webp|avif|ico|woff2?|txt|xml|webmanifest))$"
)
HOOK_DIR = ".githooks/"
MAX_BYTES = 2 * 1024 * 1024

ALLOWED_EMAILS = re.compile(r"^(demo@geosha\.ai|\d+\+[\w-]+@users\.noreply\.github\.com|noreply@github\.com)$", re.I)
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")

PATTERNS = [
    ("private key", r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    ("AWS access key", r"\b(AKIA|ASIA)[0-9A-Z]{16}\b"),
    ("AWS secret", r"(?i)aws.{0,20}(secret|key).{0,5}[:=]\s*['\"]?[A-Za-z0-9/+=]{40}"),
    ("GitHub token", r"\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b"),
    ("Google API key", r"\bAIza[0-9A-Za-z_-]{35}\b"),
    ("Slack token", r"\bxox[abprs]-[A-Za-z0-9-]{10,}"),
    ("Stripe/Razorpay live key", r"\b(sk_live_|rk_live_|rzp_live_)[A-Za-z0-9]{10,}"),
    ("Anthropic/OpenAI key", r"\b(sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,})\b"),
    ("JWT", r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"),
    ("hard-coded secret", r"(?i)\b(api[_-]?key|secret|token|passw(or)?d|pwd|client[_-]?secret|access[_-]?key)\b\s*[:=]\s*['\"][^'\"\s]{8,}['\"]"),
    ("credentials in URL", r"[a-z][a-z0-9+.-]*://[^/\s:@'\"]+:[^/\s@'\"]+@"),
    ("private IP address", r"\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b"),
    ("local file path", r"(/Users/[A-Za-z0-9._-]+|/home/[A-Za-z0-9._-]+|[A-Z]:\\\\Users\\\\)"),
    ("Indian mobile number", r"(?<![\d,.])(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\d,.])"),
    ("Aadhaar-like number", r"(?<!\d)[2-9]\d{3}\s\d{4}\s\d{4}(?!\d)"),
    ("PAN-like number", r"\b[A-Z]{5}\d{4}[A-Z]\b"),
    ("internal host", r"(?i)(bitbucket\.org|amazonaws\.com|\brds\.|s3://|\.internal\b|\buat\.|preprod|\bstaging\.|localhost:\d{4})"),
    ("AI attribution", r"(?i)(co-authored-by|generated with \[?claude|noreply@anthropic\.com)"),
]

def local_denylist():
    """Private words (internal project names, hosts) kept outside the repo in .git/info/security-denylist."""
    try:
        path = subprocess.run(["git", "rev-parse", "--git-path", "info/security-denylist"], capture_output=True, text=True, check=True).stdout.strip()
        with open(path, encoding="utf-8") as f:
            words = [w.strip() for w in f if w.strip() and not w.startswith("#")]
    except (OSError, subprocess.CalledProcessError):
        return []
    return [("private word from local denylist", r"(?i)" + "|".join(re.escape(w) for w in words))] if words else []


COMPILED = [(n, re.compile(p)) for n, p in PATTERNS + local_denylist()]


def git(*args, input_bytes=None):
    return subprocess.run(["git", *args], input=input_bytes, capture_output=True, check=True).stdout


def public_allowlist():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public-allowlist.txt")
    try:
        with open(path, encoding="utf-8") as f:
            return [l.strip() for l in f if l.strip() and not l.startswith("#")]
    except OSError:
        return []


PUBLIC_OK = public_allowlist()


def scan_text(label, text, findings):
    for phrase in PUBLIC_OK:
        text = re.sub(re.escape(phrase), lambda m: " " * len(m.group(0)), text, flags=re.I)
    for name, rx in COMPILED:
        for m in rx.finditer(text):
            line = text.count("\n", 0, m.start()) + 1
            findings.append(f"{label}:{line}: {name}: {m.group(0)[:60]!r}")
    for m in EMAIL.finditer(text):
        if not ALLOWED_EMAILS.match(m.group(0)):
            line = text.count("\n", 0, m.start()) + 1
            findings.append(f"{label}:{line}: email address not on the allow-list: {m.group(0)!r}")


def scan_file(path, data, findings):
    if not ALLOWED_FILES.match(path):
        findings.append(f"{path}: file type not allowed in a public website repo")
        return
    if len(data) > MAX_BYTES:
        findings.append(f"{path}: larger than 2 MB")
    if path.startswith(HOOK_DIR):
        return
    if b"\0" in data[:8000]:
        if path.lower().endswith((".png", ".jpg", ".jpeg", ".webp")) and (b"Exif" in data[:65536] or b"GPS" in data[:65536]):
            findings.append(f"{path}: image contains EXIF/GPS metadata, strip it first")
        return
    scan_text(path, data.decode("utf-8", "replace"), findings)


def check_identity(findings, author=None, committer=None):
    for label, ident in (("author", author), ("committer", committer)):
        if ident is None:
            continue
        m = re.search(r"<([^>]*)>", ident)
        email = m.group(1) if m else ""
        if not ALLOWED_EMAILS.match(email):
            findings.append(f"commit {label} email {email!r} is not a GitHub no-reply address")


def mode_staged():
    findings = []
    try:
        check_identity(findings, git("var", "GIT_AUTHOR_IDENT").decode(), git("var", "GIT_COMMITTER_IDENT").decode())
    except subprocess.CalledProcessError:
        findings.append("could not read commit identity")
    names = git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z").decode().split("\0")
    for path in filter(None, names):
        scan_file(path, git("show", f":{path}"), findings)
    return findings


def mode_msg(path):
    findings = []
    with open(path, encoding="utf-8", errors="replace") as f:
        text = "\n".join(l for l in f.read().splitlines() if not l.startswith("#"))
    scan_text("commit message", text, findings)
    return findings


def mode_push(old, new):
    findings = []
    zero = "0" * 40
    rng = new if old == zero else f"{old}..{new}"
    for sha in filter(None, git("rev-list", rng).decode().split()):
        meta = git("show", "-s", "--format=%an <%ae>%n%cn <%ce>%n%B", sha).decode()
        author, committer, body = (meta.split("\n", 2) + ["", ""])[:3]
        check_identity(findings, author, committer)
        scan_text(f"message {sha[:7]}", body, findings)
        for path in filter(None, git("ls-tree", "-r", "--name-only", "-z", sha).decode().split("\0")):
            scan_file(f"{path}", git("show", f"{sha}:{path}"), findings)
    return sorted(set(findings))


def mode_all():
    findings = []
    for path in filter(None, git("ls-files", "-z", "--cached", "--others", "--exclude-standard").decode().split("\0")):
        if os.path.isfile(path):
            with open(path, "rb") as f:
                scan_file(path, f.read(), findings)
    return findings


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "all"
    if mode == "staged":
        findings = mode_staged()
    elif mode == "msg":
        findings = mode_msg(sys.argv[2])
    elif mode == "push":
        findings = mode_push(sys.argv[2], sys.argv[3])
    else:
        findings = mode_all()
    if findings:
        print("\n\033[31mSECURITY SCAN FAILED: nothing was committed/pushed.\033[0m", file=sys.stderr)
        for f in findings:
            print("  - " + f, file=sys.stderr)
        print("\nRemove the item above and try again. This repo is public.\n", file=sys.stderr)
        sys.exit(1)
    print(f"security scan ({mode}): clean", file=sys.stderr)


if __name__ == "__main__":
    main()
