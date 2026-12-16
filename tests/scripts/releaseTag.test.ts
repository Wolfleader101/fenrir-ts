// @vitest-environment node
/// <reference types="node" />
// `pnpm release:tag` (scripts/release-tag.mjs). The checks are tested as a pure function;
// the script itself runs in a throwaway clone whose origin is a bare repository in a
// temporary folder, so no test pushes a tag anywhere real.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseArgs, refusals } from "../../scripts/release-tag.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));

const ready = {
  branch: "main",
  changes: [] as string[],
  relation: "same" as const,
  version: "0.4.0",
  localTag: undefined as string | undefined,
  remoteTag: false,
  head: "a".repeat(40),
};

describe("release:tag checks", () => {
  it("passes on a clean main that is origin/main, with a new version", () => {
    expect(refusals(ready)).toEqual([]);
  });

  it("refuses on another branch and says to merge the release PR", () => {
    const [message] = refusals({ ...ready, branch: "release-0.4.0" });
    expect(message).toContain('"release-0.4.0", not main');
    expect(message).toContain("Merge the release PR first");
  });

  it("refuses a detached HEAD", () => {
    expect(refusals({ ...ready, branch: "HEAD" })[0]).toContain("HEAD is detached");
  });

  it("refuses uncommitted changes", () => {
    expect(refusals({ ...ready, changes: [" M CHANGELOG.md"] })[0]).toContain("uncommitted changes to 1 tracked file.");
  });

  it("says how to catch up, push or undo when HEAD is not origin/main", () => {
    expect(refusals({ ...ready, relation: "behind" })[0]).toContain("git pull --ff-only");
    expect(refusals({ ...ready, relation: "ahead" })[0]).toContain("merge it first");
    expect(refusals({ ...ready, relation: "diverged" })[0]).toContain("have diverged");
  });

  it("refuses a version already tagged on origin: the release PR is not merged yet", () => {
    const [message] = refusals({ ...ready, remoteTag: true, localTag: ready.head });
    expect(message).toContain("v0.4.0 is already on origin");
    expect(message).toContain("Merge the release PR");
  });

  it("refuses a tag only in this clone, saying whether it is on HEAD", () => {
    expect(refusals({ ...ready, localTag: ready.head })[0]).toContain("git push origin v0.4.0");
    const elsewhere = refusals({ ...ready, localTag: "b".repeat(40) })[0];
    expect(elsewhere).toContain("not on HEAD");
    expect(elsewhere).toContain("git tag -d v0.4.0");
  });

  it("lists every reason at once", () => {
    expect(refusals({ ...ready, branch: "feature", changes: ["M a", "M b"], relation: "ahead", remoteTag: true })).toHaveLength(4);
  });

  it("takes only --yes", () => {
    expect(parseArgs([])).toEqual({ yes: false });
    expect(parseArgs(["--yes"])).toEqual({ yes: true });
    expect(parseArgs(["v0.4.0"]).error).toContain("takes no arguments");
  });
});

describe("pnpm release:tag", () => {
  let work: string;
  let clone: string;
  let origin: string;
  // Git reads no global or system config here (a user's tag signing or hooks), only this.
  let env: NodeJS.ProcessEnv;

  const run = (cwd: string, command: string, args: string[]) => {
    const result = spawnSync(command, args, { cwd, env, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const git = (cwd: string, ...args: string[]) => run(cwd, "git", args);
  const releaseTag = (...args: string[]) => answering("", ...args);
  const answering = (input: string, ...args: string[]) =>
    spawnSync(process.execPath, [join(clone, "scripts", "release-tag.mjs"), ...args], { cwd: clone, env, encoding: "utf8", input });
  const setVersion = (version: string) => {
    writeFileSync(join(clone, "package.json"), `${JSON.stringify({ name: "fenrir-ts", version }, null, 2)}\n`);
    writeFileSync(join(clone, "CHANGELOG.md"), `# Changelog\n\n## Unreleased\n\n## ${version}\n\n- Notes.\n`);
  };
  const remoteTags = () => git(origin, "tag", "--list");

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), "fenrir-release-tag-"));
    const config = join(work, "gitconfig");
    writeFileSync(config, "");
    env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: config,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    };
    origin = join(work, "origin.git");
    clone = join(work, "clone");
    git(work, "init", "--quiet", "--bare", "--initial-branch=main", origin);
    git(work, "init", "--quiet", "--initial-branch=main", clone);
    git(clone, "remote", "add", "origin", origin);
    mkdirSync(join(clone, "scripts"));
    for (const file of ["release-tag.mjs", "check-release.mjs"]) copyFileSync(join(root, "scripts", file), join(clone, "scripts", file));
    setVersion("0.4.0");
    git(clone, "add", ".");
    git(clone, "commit", "--quiet", "-m", "Release 0.4.0");
    git(clone, "push", "--quiet", "origin", "main");
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  it("tags origin/main with an annotated tag and pushes it, with --yes", () => {
    const result = releaseTag("--yes");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(remoteTags()).toBe("v0.4.0");
    expect(git(origin, "rev-parse", "v0.4.0^{commit}")).toBe(git(clone, "rev-parse", "HEAD"));
    expect(git(origin, "cat-file", "-t", "v0.4.0")).toBe("tag");
    expect(git(origin, "tag", "--list", "--format=%(contents:subject)", "v0.4.0")).toBe("fenrir-ts 0.4.0");
  });

  it("tags nothing when the answer is not yes, or stdin closes unanswered", () => {
    for (const input of ["", "n\n", "\n"]) {
      const result = answering(input);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Not tagged.");
    }
    expect(remoteTags()).toBe("");
    expect(git(clone, "tag", "--list")).toBe("");
  });

  it("asks before it tags, and tags on y", () => {
    const result = answering("y\n");
    expect(result.stdout).toContain("Tag and push? [y/N]");
    expect(result.status).toBe(0);
    expect(remoteTags()).toBe("v0.4.0");
  });

  it("refuses again once the version is tagged, until the release PR is merged", () => {
    expect(releaseTag("--yes").status).toBe(0);
    const again = releaseTag("--yes");
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("v0.4.0 is already on origin");
  });

  it("refuses on the release branch before it is merged", () => {
    git(clone, "switch", "--quiet", "-c", "release-0.4.1");
    setVersion("0.4.1");
    git(clone, "commit", "--quiet", "-am", "Release 0.4.1");
    const result = releaseTag("--yes");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('you are on "release-0.4.1", not main');
    expect(result.stderr).toContain("HEAD has commits that are not on origin/main");
    expect(remoteTags()).toBe("");
  });

  it("refuses when check-release fails, and leaves no tag", () => {
    writeFileSync(join(clone, "CHANGELOG.md"), "# Changelog\n\n## Unreleased\n\n- Not moved yet.\n\n## 0.4.0\n\n- Notes.\n");
    git(clone, "commit", "--quiet", "-am", "Unreleased notes");
    git(clone, "push", "--quiet", "origin", "main");
    const result = releaseTag("--yes");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("check-release fails on main");
    expect(remoteTags()).toBe("");
    expect(git(clone, "tag", "--list")).toBe("");
  });
});
