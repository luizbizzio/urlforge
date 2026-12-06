import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../", import.meta.url));
const git = (root, ...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();

export async function withBenchmarkBaseline(reference, run) {
  if (reference !== "origin/main") {
    const root = resolve(reference);
    return run({ root, commit: git(root, "rev-parse", "HEAD"), reference });
  }

  git(repository, "fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main");
  const commit = git(repository, "rev-parse", "--verify", "refs/remotes/origin/main^{commit}");
  const parent = realpathSync(process.env.URLFORGE_BENCHMARK_TMP ?? tmpdir());
  const root = realpathSync(mkdtempSync(join(parent, "urlforge-benchmark-main-")));
  if (dirname(root) !== parent) throw new Error("Unexpected benchmark worktree location");
  try {
    git(repository, "worktree", "add", "--quiet", "--detach", root, commit);
  } catch (error) {
    // Leave a partially created directory intact if it is no longer empty.
    try { rmdirSync(root); } catch { /* The original Git error is more useful. */ }
    throw error;
  }
  try {
    return await run({ root, commit, reference });
  } finally {
    git(repository, "worktree", "remove", root);
  }
}
