"""Publication guard (scripts/publication_guard.py): refuses private OANDA-derived research evidence in
anything a push would introduce -- at the tip AND in history -- and fails closed on unknown ancestry, ambiguous
refs, unreadable rules and git failures. Throwaway git repositories in a temp dir; the real-repository checks
run only where the real branches exist."""
import hashlib, json, os, shutil, subprocess, sys, tempfile, unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import publication_guard as G  # noqa: E402

ENV = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid", GIT_COMMITTER_NAME="t",
           GIT_COMMITTER_EMAIL="t@example.invalid", GIT_CONFIG_NOSYSTEM="1", HOME=tempfile.gettempdir())
SECRET_CONTENT = b"denylisted private evidence bytes\n"
SYNTHETIC_FIXTURE = json.dumps({
    "_source": "synthetic", "accountId": "101-004-1234567-001",
    "transactions": [{"id": "5", "type": "ORDER_FILL", "price": "1.10030", "units": "1"}],
    "candles": [{"time": "2026-01-05T00:00:00Z", "mid": {"o": "1.1", "h": "1.1", "l": "1.1", "c": "1.1"}}],
    "instrument": "EUR_USD", "granularity": "H1"}, indent=1).encode()


def sh(repo, *args):
    r = subprocess.run(["git", "-C", repo] + list(args), capture_output=True, env=ENV)
    if r.returncode:
        raise AssertionError(r.stderr.decode())
    return r.stdout.decode().strip()


class Repo(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.repo = os.path.join(self.tmp, "r")
        os.makedirs(self.repo)
        sh(self.repo, "init", "-q", "-b", "main")
        self.commit({"README.md": b"public\n"})
        sh(self.repo, "update-ref", "refs/remotes/origin/main", "HEAD")   # what is already published
        sh(self.repo, "checkout", "-q", "-b", "work")
        self.deny = os.path.join(self.tmp, "deny.json")
        with open(self.deny, "w") as fh:
            json.dump({"sha256": [hashlib.sha256(SECRET_CONTENT).hexdigest()],
                       "accountIdPlaceholders": ["101-004-1234567-001"]}, fh)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def commit(self, files, remove=()):
        for p, data in files.items():
            full = os.path.join(self.repo, p)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as fh:
                fh.write(data)
            sh(self.repo, "add", "-f", p)
        for p in remove:
            sh(self.repo, "rm", "-q", p)
        sh(self.repo, "commit", "-q", "-m", "c")
        return sh(self.repo, "rev-parse", "HEAD")

    def guard(self, ref="work", dest="research/x", remote="origin", **kw):
        kw.setdefault("denylist", self.deny)
        return G.run(self.repo, remote, ref, dest, **kw)

    def rules(self, rep):
        return {f["rule"] for f in rep["findings"]}


class Accepts(Repo):
    def test_POSITIVE_a_legitimate_synthetic_fixture_passes(self):
        self.commit({"tests/execution/fixtures/synthetic.json": SYNTHETIC_FIXTURE, "scripts/x.py": b"print(1)\n"})
        code, rep = self.guard()
        self.assertEqual((code, rep["findings"]), (G.PASS, []), rep)
        self.assertEqual((rep["commitsIntroduced"], rep["blobsChecked"]), (1, 2))   # non-vacuous

    def test_nothing_new_passes_with_zero_counts(self):
        code, rep = self.guard(ref="main", dest="main")
        self.assertEqual((code, rep["commitsIntroduced"], rep["blobsChecked"]), (G.PASS, 0, 0), rep)

    def test_already_published_content_is_not_reintroduced(self):
        sh(self.repo, "checkout", "-q", "main")
        self.commit({"old/evidence.bin": SECRET_CONTENT})
        sh(self.repo, "update-ref", "refs/remotes/origin/main", "HEAD")
        sh(self.repo, "checkout", "-q", "-b", "later")
        self.commit({"scripts/y.py": b"print(2)\n"})
        code, rep = self.guard(ref="later")
        self.assertEqual(code, G.PASS, rep)


class Blocks(Repo):
    def test_private_files_at_the_tip(self):
        self.commit({"research-private/oanda-s1/EUR_USD.H1.BA.json": b"{}",
                     "scripts/research/pilot/COSTPROFILE-S1-2026-v1.json": b"{}"})
        code, rep = self.guard()
        self.assertEqual(code, G.BLOCKED)
        self.assertTrue({"path inside research-private/", "cost profile (OANDA-derived aggregates)"} <= self.rules(rep))

    def test_private_file_added_then_deleted_is_still_blocked(self):
        self.commit({"docs/MOGO_OANDA_SPREAD_EVIDENCE_S1.md": SECRET_CONTENT})
        self.commit({}, remove=["docs/MOGO_OANDA_SPREAD_EVIDENCE_S1.md"])
        self.assertFalse(os.path.exists(os.path.join(self.repo, "docs", "MOGO_OANDA_SPREAD_EVIDENCE_S1.md")))
        code, rep = self.guard()
        self.assertEqual(code, G.BLOCKED)
        self.assertTrue({"private S-1/S-2 report", "content on the private-evidence denylist"} <= self.rules(rep), rep)

    def test_innocently_named_private_content_deleted_later_is_still_blocked(self):
        """Only the CONTENT rule can see this one: the name is ordinary and the tip no longer has it."""
        self.commit({"notes/scratch.txt": SECRET_CONTENT})
        self.commit({"scripts/z.py": b"print(3)\n"}, remove=["notes/scratch.txt"])
        code, rep = self.guard()
        self.assertEqual(code, G.BLOCKED, rep)
        self.assertEqual(self.rules(rep), {"content on the private-evidence denylist"})

    def test_private_reports_by_name_and_renamed_copies_by_content(self):
        self.commit({"MOGO_RESEARCH_MEASURED_COST_INTEGRATION_S2.md": b"# report\n", "notes/innocent.md": SECRET_CONTENT})
        code, rep = self.guard()
        self.assertEqual(code, G.BLOCKED)
        paths = {(f["path"], f["rule"]) for f in rep["findings"]}
        self.assertIn(("MOGO_RESEARCH_MEASURED_COST_INTEGRATION_S2.md", "private S-1/S-2 report"), paths)
        self.assertIn(("notes/innocent.md", "content on the private-evidence denylist"), paths)

    def test_private_documents_raw_responses_and_account_data_by_content(self):
        raw = json.dumps({"instrument": "EUR_USD", "granularity": "H1", "candles": [
            {"time": "t", "bid": {"o": "1.1"}, "ask": {"o": "1.2"}, "complete": True}]}).encode()
        self.commit({"a/profile.json": json.dumps({"schema": "mogo.cost-profile.v1"}).encode(),
                     "b/data.json": raw,
                     "c/config.txt": b"account 101-001-" + b"5" * 8 + b"-001\n",  # built: not a literal
                     "d/env.txt": b"token " + b"a" * 32 + b"-" + b"b" * 32 + b"\n"})
        code, rep = self.guard()
        self.assertEqual(code, G.BLOCKED)
        self.assertTrue({"private S-1/S-2 document (schema mogo.cost-profile.v1)", "OANDA bid/ask candle response",
                         "account-ID-shaped token not on the placeholder allowlist",
                         "OANDA-token-shaped string"} <= self.rules(rep), rep)

    def test_a_non_fast_forward_destination_is_blocked(self):
        sh(self.repo, "checkout", "-q", "main")
        self.commit({"x.md": b"published later\n"})
        sh(self.repo, "update-ref", "refs/remotes/origin/research/x", "HEAD")
        sh(self.repo, "checkout", "-q", "work")
        self.commit({"y.md": b"ok\n"})
        code, rep = self.guard()
        self.assertEqual(code, G.BLOCKED)
        self.assertTrue(any("fast-forward" in r for r in self.rules(rep)))


class FailsClosed(Repo):
    def test_missing_remote_ancestry_is_an_error(self):
        self.commit({"y.md": b"ok\n"})
        code, rep = self.guard(remote="upstream")
        self.assertEqual(code, G.ERROR)
        self.assertIn("no remote-tracking refs", rep["error"])
        self.assertEqual(self.guard(remote="upstream", bases=["main"])[0], G.PASS)  # explicit base: positive control

    def test_ambiguous_and_unknown_refs_are_errors(self):
        self.commit({"y.md": b"ok\n"})
        sh(self.repo, "tag", "work", "main")
        code, rep = self.guard()
        self.assertEqual(code, G.ERROR)
        self.assertIn("ambiguous", rep["error"])
        self.assertEqual(self.guard(ref="refs/heads/work")[0], G.PASS)
        self.assertEqual(self.guard(ref="no-such-branch")[0], G.ERROR)
        self.assertEqual(self.guard(dest="refs/heads/x")[0], G.ERROR)

    def test_unreadable_rules_missing_private_dir_and_non_repository_are_errors(self):
        self.commit({"y.md": b"ok\n"})
        self.assertEqual(self.guard(denylist=os.path.join(self.tmp, "absent.json"))[0], G.ERROR)
        with open(self.deny, "w") as fh:
            json.dump({"sha256": [], "accountIdPlaceholders": []}, fh)
        self.assertEqual(self.guard()[0], G.ERROR)
        self.assertEqual(G.run(self.tmp, "origin", "work", "research/x", denylist=self.deny)[0], G.ERROR)

    def test_local_private_directory_contents_are_denylisted(self):
        os.makedirs(os.path.join(self.repo, "collector", "research-private"))
        with open(os.path.join(self.repo, "collector", "research-private", "x.json"), "wb") as fh:
            fh.write(b"fresh private bytes\n")
        self.commit({"elsewhere/copy.json": b"fresh private bytes\n"})
        code, rep = self.guard()
        self.assertEqual(code, G.BLOCKED)
        self.assertIn("content on the private-evidence denylist", self.rules(rep))
        self.assertEqual(self.guard(private_dirs=[os.path.join(self.tmp, "nope")])[0], G.ERROR)

    def test_there_is_no_override(self):
        with self.assertRaises(SystemExit):
            G.main(["--remote", "origin", "--ref", "work", "--dest", "x", "--force"])
        with self.assertRaises(SystemExit):
            G.main(["--remote", "origin", "--ref", "work", "--dest", "x", "--skip"])
        src = open(G.__file__).read()
        self.assertNotIn("os.environ", src)

    def test_cli_exit_codes(self):
        self.commit({"research-private/a.txt": b"x\n"})
        r = subprocess.run([sys.executable, "-B", G.__file__, "--repo", self.repo, "--remote", "origin", "--ref", "work",
                            "--dest", "research/x"], capture_output=True, text=True, env=ENV)
        self.assertEqual(r.returncode, G.BLOCKED, r.stdout + r.stderr)
        self.assertIn("DO NOT PUSH", r.stdout)


REAL = os.environ.get("MOGO_GUARD_REAL_REPO", REPO)


def _ref(name):
    r = subprocess.run(["git", "-C", REAL, "rev-parse", "--verify", "--quiet", name], capture_output=True)
    return r.returncode == 0


@unittest.skipUnless(_ref("refs/heads/claude/research-s2-public-20261209") and
                     _ref("refs/heads/claude/research-discovery-phase2-20261207"),
                     "the real research branches exist only in the operator's repository")
class RealBranches(unittest.TestCase):
    def test_private_research_branch_is_blocked_and_public_branch_passes(self):
        code, rep = G.run(REAL, "origin", "refs/heads/claude/research-discovery-phase2-20261207", "research/p")
        self.assertEqual(code, G.BLOCKED, rep)
        self.assertTrue({"cost profile (OANDA-derived aggregates)", "private S-1/S-2 report"} <=
                        {f["rule"] for f in rep["findings"]})
        code, rep = G.run(REAL, "origin", "refs/heads/claude/research-s2-public-20261209", "research/q")
        self.assertEqual(code, G.PASS, rep)
        self.assertGreater(rep["blobsChecked"], 0)


if __name__ == "__main__":
    unittest.main()


CLAUDE_MD = os.path.join(REPO, "CLAUDE.md")


def documented_deploy_block():
    s = open(CLAUDE_MD).read()
    a, b = s.index("<!-- guarded-deploy:begin"), s.index("<!-- guarded-deploy:end -->")
    block = s[a:b].split("```")[1].strip()
    assert block.startswith('cd ~/Desktop/"Forex Hub"'), block[:40]
    return block


class DocumentedBundleProcedure(unittest.TestCase):
    """Runs the CLAUDE.md deploy block VERBATIM (only the placeholders and the cd target substituted) against a
    throwaway local bare repository standing in for origin. Nothing leaves the temp dir."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.remote = os.path.join(self.tmp, "remote.git")
        seed = os.path.join(self.tmp, "seed")
        os.makedirs(os.path.join(seed, "scripts"))
        sh(seed, "init", "-q", "-b", "mogo-main")
        for f in ("publication_guard.py", "publication_guard_denylist.json"):
            shutil.copy(os.path.join(REPO, "scripts", f), os.path.join(seed, "scripts", f))
        with open(os.path.join(seed, "index.html"), "w") as fh:
            fh.write("<html></html>\n")
        sh(seed, "add", "-A")
        sh(seed, "commit", "-q", "-m", "published")
        subprocess.run(["git", "clone", "-q", "--bare", seed, self.remote], check=True, env=ENV, capture_output=True)
        self.op = os.path.join(self.tmp, "operator")
        self.dev = os.path.join(self.tmp, "dev")
        for d in (self.op, self.dev):
            subprocess.run(["git", "clone", "-q", self.remote, d], check=True, env=ENV, capture_output=True)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def release(self, name, files):
        sh(self.dev, "checkout", "-q", "-b", name, "origin/mogo-main")
        for p, data in files.items():
            full = os.path.join(self.dev, p)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as fh:
                fh.write(data)
            sh(self.dev, "add", "-f", p)
        sh(self.dev, "commit", "-q", "-m", name)
        bundle = os.path.join(self.tmp, name + ".bundle")
        sh(self.dev, "bundle", "create", bundle, name)
        cmd = documented_deploy_block().replace('cd ~/Desktop/"Forex Hub"', 'cd "%s"' % self.op)
        cmd = cmd.replace("<bundle>", bundle).replace("<branch>", name).replace("<release>", name)
        r = subprocess.run(["bash", "-c", cmd], capture_output=True, text=True, env=ENV)
        return r, sh(self.dev, "rev-parse", "HEAD")

    def remote_tip(self):
        return subprocess.run(["git", "--git-dir", self.remote, "rev-parse", "mogo-main"], capture_output=True,
                              text=True, env=ENV).stdout.strip()

    def test_POSITIVE_a_clean_release_deploys_through_the_documented_command(self):
        before = self.remote_tip()
        r, tip = self.release("rel-ok", {"tests/execution/fixtures/synthetic.json": SYNTHETIC_FIXTURE})
        self.assertIn("PUBLICATION GUARD: PASS", r.stdout, r.stdout + r.stderr)
        self.assertIn("=== DEPLOYED OK ===", r.stdout)
        self.assertEqual(self.remote_tip(), tip)
        self.assertNotEqual(before, tip)

    def test_a_release_with_private_history_is_stopped_before_the_push(self):
        before = self.remote_tip()
        r, _ = self.release("rel-bad", {"research-private/oanda-s1/ATTEMPTS.json": b"[]\n"})
        self.assertIn("PUBLICATION GUARD: BLOCKED", r.stdout, r.stdout + r.stderr)
        self.assertNotIn("DEPLOYED OK", r.stdout)
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.remote_tip(), before)   # nothing was published

    def test_no_published_guard_means_no_push(self):
        """Fails closed when origin/mogo-main has no guard to take (e.g. it was deleted upstream)."""
        sh(self.dev, "checkout", "-q", "origin/mogo-main")
        sh(self.dev, "rm", "-q", "scripts/publication_guard.py")
        sh(self.dev, "commit", "-q", "-m", "drop guard")
        sh(self.dev, "push", "-q", "origin", "HEAD:mogo-main")
        before = self.remote_tip()
        r, _ = self.release("rel-x", {"a.txt": b"fine\n"})
        self.assertNotIn("DEPLOYED OK", r.stdout)
        self.assertEqual(self.remote_tip(), before)
