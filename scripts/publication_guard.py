#!/usr/bin/env python3
"""Publication guard: before ANY push, check what a ref would introduce to a remote, and refuse private
OANDA-derived research evidence. Read-only: it runs git plumbing, never fetches, pushes or writes.

    python3 scripts/publication_guard.py --remote origin --ref <branch-or-commit> --dest <remote-branch>

Exit 0 PASS (prints PUBLICATION GUARD: PASS), 1 BLOCKED, 2 ERROR. Anything but 0 means DO NOT PUSH.
There is no override flag or environment variable; an operator who disagrees edits the rules in a reviewed
commit.

WHAT IS CHECKED. Every commit and object reachable from --ref but from none of the remote's
remote-tracking refs (plus any --base) -- that is, everything the push could introduce, INCLUDING files
added in one commit and deleted in a later one, which are still in the history being pushed.
  paths   (each A/C/M/R path in each introduced commit, merges included):
          a 'research-private' path component; COSTPROFILE-*.json; the private S-1/S-2 report names;
          S-1 raw-response names <AAA>_<BBB>.H1.BA.json
  content (each introduced blob):
          SHA-256 on the denylist (publication_guard_denylist.json, plus every file currently present in
          any local research-private directory); JSON whose top-level "schema" is a private S-1/S-2
          schema; an OANDA bid/ask candle response (instrument + granularity + candles with bid and ask);
          an account-ID-shaped token (NNN-NNN-NNNNNN(NN)-NNN) not on the known-placeholder allowlist; an
          OANDA-token-shaped string (32 hex - 32 hex)
  shape   the destination must fast-forward from its remote-tracking ref (no force push), and the
          remote must have at least one remote-tracking ref (otherwise ancestry is unknown: ERROR).

LIMITS. Remote-tracking refs are only as fresh as the last fetch; a stale ref makes the check stricter, not
weaker, unless the remote has LOST history since (then pass --base explicitly). Content rules are exact
signatures of the evidence MOGO holds, not a general secret scanner.
"""
import argparse, hashlib, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
DENYLIST = os.path.join(HERE, "publication_guard_denylist.json")
PASS, BLOCKED, ERROR = 0, 1, 2

PRIVATE_DIR_NAME = "research-private"
PRIVATE_REPORTS = {"MOGO_OANDA_SPREAD_EVIDENCE_S1.md", "MOGO_RESEARCH_MEASURED_COST_INTEGRATION_S2.md"}
COSTPROFILE_RE = re.compile(r"^COSTPROFILE-.*\.json$")
RAW_RESPONSE_RE = re.compile(r"^[A-Z]{3}_[A-Z]{3}\.H1\.BA\.json$")
PRIVATE_SCHEMAS = {"mogo.s1-ba-candles.v1", "mogo.s1-spread-proxy.v1", "mogo.s1-cost-evidence.v1",
                   "mogo.cost-profile.v1"}
ACCOUNT_RE = re.compile(rb"(?<![0-9-])[0-9]{3}-[0-9]{3}-[0-9]{6,8}-[0-9]{3}(?![0-9-])")
TOKEN_RE = re.compile(rb"(?<![0-9a-f])[0-9a-f]{32}-[0-9a-f]{32}(?![0-9a-f])")
MAX_JSON = 64 * 1024 * 1024


class GuardError(Exception):
    pass


def git(repo, *args, data=None):
    r = subprocess.run(["git", "-C", repo] + list(args), input=data, capture_output=True)
    if r.returncode != 0:
        raise GuardError("git %s failed: %s" % (" ".join(args[:2]), r.stderr.decode("utf-8", "replace").strip()[:300]))
    return r.stdout


def load_denylist(path=DENYLIST):
    try:
        with open(path) as fh:
            doc = json.load(fh)
        deny = {h.lower() for h in doc["sha256"]}
        allow = set(doc["accountIdPlaceholders"])
    except (OSError, ValueError, KeyError, TypeError) as e:
        raise GuardError("denylist unreadable (%s): %s" % (path, e))
    if not deny or not allow:
        raise GuardError("denylist is empty")
    return deny, allow


def private_dir_hashes(repo, extra_dirs=()):
    """Every file in a local research-private directory (repo root or one level below), plus --private-dir."""
    dirs = list(extra_dirs)
    for top in [repo] + [os.path.join(repo, d) for d in sorted(os.listdir(repo))
                         if os.path.isdir(os.path.join(repo, d)) and d != ".git"]:
        cand = os.path.join(top, PRIVATE_DIR_NAME)
        if os.path.isdir(cand):
            dirs.append(cand)
    out = set()
    for d in dirs:
        if not os.path.isdir(d):
            raise GuardError("private dir not found: %s" % d)
        for dp, _, fn in os.walk(d):
            for f in fn:
                p = os.path.join(dp, f)
                if os.path.isfile(p) and not os.path.islink(p):
                    try:
                        with open(p, "rb") as fh:
                            out.add(hashlib.sha256(fh.read()).hexdigest())
                    except OSError as e:
                        raise GuardError("private file unreadable: %s (%s)" % (p, e))
    return out, dirs


def resolve_ref(repo, ref):
    if not ref or ref.startswith("-"):
        raise GuardError("bad ref")
    if not ref.startswith("refs/") and not re.fullmatch(r"[0-9a-f]{7,40}", ref):
        hits = [p + ref for p in ("refs/heads/", "refs/tags/", "refs/remotes/")
                if subprocess.run(["git", "-C", repo, "show-ref", "--verify", "--quiet", p + ref]).returncode == 0]
        if len(hits) > 1:
            raise GuardError("ambiguous ref %s: %s" % (ref, ", ".join(hits)))
    return git(repo, "rev-parse", "--verify", "--quiet", ref + "^{commit}").decode().strip()


def check_path(path):
    parts = path.split("/")
    name = parts[-1]
    if PRIVATE_DIR_NAME in parts:
        return "path inside research-private/"
    if COSTPROFILE_RE.match(name):
        return "cost profile (OANDA-derived aggregates)"
    if name in PRIVATE_REPORTS:
        return "private S-1/S-2 report"
    if RAW_RESPONSE_RE.match(name):
        return "S-1 raw OANDA response file name"
    return None


def check_blob(data, deny, allow):
    found = []
    if hashlib.sha256(data).hexdigest() in deny:
        found.append("content on the private-evidence denylist")
    head = data.lstrip(b"\xef\xbb\xbf \t\r\n")[:1]
    if head in (b"{", b"[") and len(data) <= MAX_JSON:
        try:
            doc = json.loads(data)
        except ValueError:
            doc = None
        if isinstance(doc, dict):
            if doc.get("schema") in PRIVATE_SCHEMAS:
                found.append("private S-1/S-2 document (schema %s)" % doc["schema"])
            c = doc.get("candles")
            if "instrument" in doc and "granularity" in doc and isinstance(c, list) and c and \
                    isinstance(c[0], dict) and isinstance(c[0].get("bid"), dict) and isinstance(c[0].get("ask"), dict):
                found.append("OANDA bid/ask candle response")
    for m in set(ACCOUNT_RE.findall(data)):
        if m.decode() not in allow:
            found.append("account-ID-shaped token not on the placeholder allowlist")
            break
    if TOKEN_RE.search(data):
        found.append("OANDA-token-shaped string")
    return found


def run(repo, remote, ref, dest, bases=(), private_dirs=(), denylist=DENYLIST):
    """Returns (code, report dict). Never raises: an internal failure is ERROR."""
    rep = {"ref": ref, "remote": remote, "dest": dest, "findings": []}
    try:
        repo = git(repo, "rev-parse", "--show-toplevel").decode().strip()
        if not remote or not re.fullmatch(r"[A-Za-z0-9._-]+", remote):
            raise GuardError("bad remote name")
        if not dest or dest.startswith("-") or ".." in dest or dest.startswith("refs/"):
            raise GuardError("bad destination branch (give the remote branch name, e.g. research/x)")
        deny, allow = load_denylist(denylist)
        priv, used_dirs = private_dir_hashes(repo, private_dirs)
        deny |= priv
        rep["privateDirs"], rep["denylistSize"] = used_dirs, len(deny)
        tip = resolve_ref(repo, ref)
        rep["commit"] = tip
        tracking = git(repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes/%s/" % remote).decode().split("\n")
        tracking = dict(l.split(" ", 1) for l in tracking if l.strip())
        base_shas = sorted(set(tracking.values()) | {git(repo, "rev-parse", "--verify", b + "^{commit}").decode().strip()
                                                     for b in bases})
        if not base_shas:
            raise GuardError("no remote-tracking refs for '%s' and no --base: what is already published is unknown" % remote)
        rep["bases"] = len(base_shas)
        dref = "refs/remotes/%s/%s" % (remote, dest)
        if dref in tracking:
            r = subprocess.run(["git", "-C", repo, "merge-base", "--is-ancestor", tracking[dref], tip])
            if r.returncode == 1:
                rep["findings"].append({"commit": tip, "path": "", "rule": "not a fast-forward of %s/%s: a push would "
                                        "need force and could discard published history" % (remote, dest)})
            elif r.returncode != 0:
                raise GuardError("ancestry check failed")
        nots = ["^" + b for b in base_shas]
        log = git(repo, "log", "--format=C %H", "--name-status", "--no-renames", "-m", "--diff-filter=ACMR",
                  "-z", tip, *nots).decode("utf-8", "surrogateescape")
        commits, paths, cur = set(), 0, None
        toks = [t for t in re.split(r"[\x00\n]", log) if t != ""]
        i = 0
        while i < len(toks):
            t = toks[i]
            if t.startswith("C ") and re.fullmatch(r"C [0-9a-f]{40}", t):
                cur = t[2:]
                commits.add(cur)
                i += 1
                continue
            if t in ("A", "C", "M", "R", "T") or re.fullmatch(r"[ACMRT][0-9]*", t):
                path = toks[i + 1]
                paths += 1
                why = check_path(path)
                if why:
                    rep["findings"].append({"commit": cur, "path": path, "rule": why})
                i += 2
                continue
            raise GuardError("unparsed git log token: %r" % t[:80])
        objs = git(repo, "rev-list", "--objects", tip, *nots).decode("utf-8", "surrogateescape").splitlines()
        named = {}
        for l in objs:
            sha, _, path = l.partition(" ")
            named.setdefault(sha, path)
        types = git(repo, "cat-file", "--batch-check=%(objectname) %(objecttype)",
                    data="\n".join(named).encode() + b"\n").decode().splitlines() if named else []
        if len(types) != len(named) or any(l.endswith(" missing") for l in types):
            raise GuardError("object type lookup incomplete")
        blobs = [l.split()[0] for l in types if l.endswith(" blob")]
        if blobs:
            out = git(repo, "cat-file", "--batch", data="\n".join(blobs).encode() + b"\n")
            pos = 0
            for sha in blobs:
                nl = out.index(b"\n", pos)
                hdr = out[pos:nl].split()
                if len(hdr) != 3 or hdr[0].decode() != sha or hdr[1] != b"blob":
                    raise GuardError("blob read failed for %s" % sha)
                size = int(hdr[2])
                data = out[nl + 1:nl + 1 + size]
                pos = nl + 1 + size + 1
                for why in check_blob(data, deny, allow):
                    rep["findings"].append({"commit": "", "path": named[sha], "blob": sha, "rule": why})
        rep.update({"commitsIntroduced": len(commits), "pathsChecked": paths, "blobsChecked": len(blobs)})
        rep["verdict"] = "BLOCKED" if rep["findings"] else "PASS"
        return (BLOCKED if rep["findings"] else PASS), rep
    except Exception as e:  # fail closed on anything unexpected
        rep["verdict"], rep["error"] = "ERROR", "%s: %s" % (type(e).__name__, e)
        return ERROR, rep


def main(argv=None):
    ap = argparse.ArgumentParser(description="Refuse publication of private OANDA-derived research evidence.",
                                 allow_abbrev=False)
    ap.add_argument("--remote", required=True, help="remote the push would go to (e.g. origin)")
    ap.add_argument("--ref", required=True, help="local branch, tag or commit to be pushed")
    ap.add_argument("--dest", required=True, help="remote branch name it would be pushed to")
    ap.add_argument("--base", action="append", default=[], help="extra commit known to be published")
    ap.add_argument("--private-dir", action="append", default=[], help="extra private evidence directory")
    ap.add_argument("--repo", default=".")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    code, rep = run(a.repo, a.remote, a.ref, a.dest, a.base, a.private_dir)
    if a.json:
        print(json.dumps(rep, indent=1, sort_keys=True))
    else:
        print("PUBLICATION GUARD: %s  (%s -> %s/%s)" % (rep["verdict"], a.ref, a.remote, a.dest))
        if "error" in rep:
            print("  error: " + rep["error"])
        else:
            print("  introduced: %d commits, %d paths, %d blobs; compared against %d published tips (as of the "
                  "last fetch)" % (rep["commitsIntroduced"], rep["pathsChecked"], rep["blobsChecked"], rep["bases"]))
        for f in rep["findings"][:50]:
            print("  BLOCK %s  %s%s" % (f["rule"], f["path"], ("  (commit %s)" % f["commit"][:10]) if f.get("commit") else ""))
        if len(rep["findings"]) > 50:
            print("  ... %d more" % (len(rep["findings"]) - 50))
        if code != PASS:
            print("  DO NOT PUSH.")
    return code


if __name__ == "__main__":
    sys.exit(main())
