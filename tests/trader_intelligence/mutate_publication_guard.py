#!/usr/bin/env python3
"""Fault injection for scripts/publication_guard.py and the CLAUDE.md deploy command that runs it: each
critical safeguard is removed in a temp COPY,
and tests.trader_intelligence.test_publication_guard must fail. __pycache__ not copied.

    python3 tests/trader_intelligence/mutate_publication_guard.py
"""
import os, shutil, subprocess, sys, tempfile

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
M = "scripts/publication_guard.py"

MUTANTS = [
    ("history ignored: only the tip commit's paths", '"--diff-filter=ACMR",\n', '"--diff-filter=ACMR", "-1",\n'),
    ("history ignored: only the tip tree's objects", 'git(repo, "rev-list", "--objects", tip, *nots)',
     'git(repo, "rev-list", "--objects", tip + "^{tree}")'),
    ("unknown ancestry treated as nothing published", "        if not base_shas:\n", "        if False:\n"),
    ("internal failure reported as PASS", "        return ERROR, rep\n", "        return PASS, rep\n"),
    ("ambiguous ref accepted", "        if len(hits) > 1:\n", "        if False:\n"),
    ("denylisted content accepted", "    if hashlib.sha256(data).hexdigest() in deny:\n", "    if False:\n"),
    ("force push accepted", "            if r.returncode == 1:\n", "            if False:\n"),
    ("account placeholder allowlist bypassed", "        if m.decode() not in allow:\n", "        if False:\n"),
    ("private-dir contents not denylisted", "        deny |= priv\n", "        pass\n"),
    # the documented operator procedure (CLAUDE.md) -- the guard step must gate the push
    ("guard step dropped from the deploy command",
     '  && python3 "$G/scripts/publication_guard.py" --repo . --remote origin --ref refs/temp/<release> --dest mogo-main \\\n',
     "", "CLAUDE.md"),
    ("guard result ignored by the deploy command",
     "--ref refs/temp/<release> --dest mogo-main \\\n  && git push",
     "--ref refs/temp/<release> --dest mogo-main ; true \\\n  && git push", "CLAUDE.md"),
]


def main():
    survivors = []
    for name, old, new, *target in MUTANTS:
        tmp = tempfile.mkdtemp()
        try:
            for d in ("scripts", "tests"):
                shutil.copytree(os.path.join(REPO, d), os.path.join(tmp, d),
                                ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.replay-package.json"))
            shutil.copy(os.path.join(REPO, "CLAUDE.md"), os.path.join(tmp, "CLAUDE.md"))
            p = os.path.join(tmp, target[0] if target else M)
            src = open(p).read()
            if src.count(old) != 1:
                print("BROKEN MUTANT (anchor count %d): %s" % (src.count(old), name))
                survivors.append(name)
                continue
            open(p, "w").write(src.replace(old, new))
            r = subprocess.run([sys.executable, "-B", "-W", "ignore", "-m", "unittest",
                                "tests.trader_intelligence.test_publication_guard"],
                               cwd=tmp, capture_output=True, text=True, timeout=900)
            killed = r.returncode != 0
            print("%s  %s" % ("KILLED  " if killed else "SURVIVED", name), flush=True)
            if not killed:
                survivors.append(name)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    print("\n%d/%d killed" % (len(MUTANTS) - len(survivors), len(MUTANTS)))
    return 1 if survivors else 0


if __name__ == "__main__":
    sys.exit(main())
