// Tags a release: creates the annotated tag v<version> on main and pushes it, which
// starts the Release workflow (see RELEASING.md, step 3). Run it on main once the
// release PR is merged:
//
//   pnpm release:tag          asks before it tags and pushes
//   pnpm release:tag --yes    does not ask
//
// It refuses, and says what to do instead, unless: the branch is main, the
// working tree has no uncommitted changes to tracked files, HEAD is origin/main
// after a fetch, the tag v<version> (version from package.json at origin/main)
// is on neither this clone nor origin, and `check-release.mjs v<version>` passes.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";

const REMOTE = "origin";
const BRANCH = "main";

/**
 * Reads the command line: no arguments but `--yes`.
 * @param {string[]} args
 * @returns {{ yes: boolean, error?: string }}
 */
export function parseArgs(args) {
  const unknown = args.filter((arg) => arg !== "--yes");
  if (unknown.length > 0) {
    return {
      yes: false,
      error: `unknown argument ${unknown.map((arg) => `"${arg}"`).join(", ")}. It takes no arguments: the version comes from package.json on ${REMOTE}/${BRANCH}. Only --yes (do not ask) is allowed.`,
    };
  }
  return { yes: args.includes("--yes") };
}

/**
 * The state of the clone the checks read, gathered after `git fetch`.
 * @typedef {object} TagState
 * @property {string} branch         the current branch, or "HEAD" when detached
 * @property {string[]} changes      `git status --porcelain` lines for tracked files
 * @property {"same" | "behind" | "ahead" | "diverged"} relation  HEAD against origin/main
 * @property {string} version        "version" in package.json at origin/main
 * @property {string | undefined} localTag   the commit the tag v<version> points at in this clone
 * @property {boolean} remoteTag     whether origin has the tag v<version>
 * @property {string} head           HEAD's commit
 */

/**
 * Every reason not to tag, each with what to do instead. Empty when the tag can be made.
 * @param {TagState} state
 * @returns {string[]}
 */
export function refusals(state) {
  const tag = `v${state.version}`;
  const found = [];
  if (state.branch !== BRANCH) {
    const where = state.branch === "HEAD" ? "HEAD is detached" : `you are on "${state.branch}"`;
    found.push(
      `${where}, not ${BRANCH}. Merge the release PR first if it is still open, then \`git switch ${BRANCH} && git pull --ff-only\` and run this again.`,
    );
  }
  if (state.changes.length > 0) {
    found.push(
      `the working tree has uncommitted changes to ${state.changes.length} tracked file${state.changes.length === 1 ? "" : "s"}. Commit them through a PR or stash them first: the release is what is on ${BRANCH}.`,
    );
  }
  if (state.relation === "behind") {
    found.push(`HEAD is behind ${REMOTE}/${BRANCH}. Run \`git pull --ff-only\` and run this again.`);
  } else if (state.relation === "ahead") {
    found.push(
      `HEAD has commits that are not on ${REMOTE}/${BRANCH}. A release is tagged only on what is merged: put them in a PR and merge it first, or drop them with \`git reset --keep ${REMOTE}/${BRANCH}\`.`,
    );
  } else if (state.relation === "diverged") {
    found.push(
      `HEAD and ${REMOTE}/${BRANCH} have diverged. Move your local commits to a branch, then \`git reset --keep ${REMOTE}/${BRANCH}\` and run this again.`,
    );
  }
  if (state.remoteTag) {
    found.push(
      `${tag} is already on ${REMOTE}, so package.json on ${BRANCH} still names a version that has been tagged. Merge the release PR that sets the new version first (RELEASING.md, step 1), then \`git pull --ff-only\` and run this again.`,
    );
  } else if (state.localTag !== undefined) {
    found.push(
      state.localTag === state.head
        ? `${tag} already exists in this clone, on HEAD, but not on ${REMOTE}: push it with \`git push ${REMOTE} ${tag}\`, or delete it with \`git tag -d ${tag}\` and run this again.`
        : `${tag} already exists in this clone, on ${state.localTag.slice(0, 12)}, not on HEAD. Delete it with \`git tag -d ${tag}\` and run this again.`,
    );
  }
  return found;
}

/**
 * Runs git in the current directory.
 * @param {string[]} args
 * @returns {{ ok: boolean, out: string, err: string }}
 */
function git(args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  return { ok: result.status === 0, out: (result.stdout ?? "").trim(), err: (result.stderr ?? "").trim() };
}

/**
 * Runs git and stops the script with `message` if it fails.
 * @param {string[]} args
 * @param {string} message
 */
function gitOrExit(args, message) {
  const result = git(args);
  if (!result.ok) fail([`${message}${result.err ? `\n  git: ${result.err}` : ""}`]);
  return result.out;
}

/** @param {string[]} messages @returns {never} */
function fail(messages) {
  console.error("release:tag: not tagging.");
  for (const message of messages) console.error(`- ${message}`);
  process.exit(1);
}

/** @returns {TagState} */
function readState() {
  gitOrExit(["fetch", "--quiet", REMOTE], `\`git fetch ${REMOTE}\` failed. Check your network and that "${REMOTE}" is the GitHub repository, then run this again.`);
  const remoteRef = `refs/remotes/${REMOTE}/${BRANCH}`;
  const originMain = gitOrExit(["rev-parse", "--verify", "--quiet", remoteRef], `there is no ${REMOTE}/${BRANCH} after the fetch.`);
  const head = gitOrExit(["rev-parse", "--verify", "HEAD"], "this clone has no commits.");
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).out;
  const changes = git(["status", "--porcelain", "--untracked-files=no"]).out.split("\n").filter(Boolean);

  let relation = /** @type {TagState["relation"]} */ ("same");
  if (head !== originMain) {
    const headOnMain = git(["merge-base", "--is-ancestor", head, originMain]).ok;
    const mainInHead = git(["merge-base", "--is-ancestor", originMain, head]).ok;
    relation = headOnMain ? "behind" : mainInHead ? "ahead" : "diverged";
  }

  const manifest = gitOrExit(["show", `${originMain}:package.json`], `package.json could not be read at ${REMOTE}/${BRANCH}.`);
  const { version } = JSON.parse(manifest);
  if (typeof version !== "string" || version === "") fail([`package.json at ${REMOTE}/${BRANCH} has no "version".`]);
  const tag = `v${version}`;

  const local = git(["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]);
  const remote = git(["ls-remote", "--tags", REMOTE, `refs/tags/${tag}`]);
  if (!remote.ok) fail([`\`git ls-remote ${REMOTE}\` failed, so it is not known whether ${tag} is on ${REMOTE}. Run this again.\n  git: ${remote.err}`]);

  return { branch, changes, relation, version, localTag: local.ok ? local.out : undefined, remoteTag: remote.out !== "", head };
}

/** @param {string[]} args */
async function main(args) {
  const options = parseArgs(args);
  if (options.error) fail([options.error]);

  const state = readState();
  const found = refusals(state);
  if (found.length > 0) fail(found);

  const tag = `v${state.version}`;
  const root = git(["rev-parse", "--show-toplevel"]).out;
  // The tree is clean and HEAD is origin/main, so this reads main's package.json and CHANGELOG.md.
  const check = spawnSync(process.execPath, [join(root, "scripts", "check-release.mjs"), tag], { stdio: "inherit" });
  if (check.status !== 0) {
    fail([`check-release fails on ${BRANCH} (above). Fix package.json or CHANGELOG.md in a PR, merge it, then run this again.`]);
  }

  const subject = git(["log", "-1", "--format=%s", state.head]).out;
  console.log(`\nTag ${tag} (fenrir-ts ${state.version}) on ${state.head.slice(0, 12)} "${subject}", which is ${REMOTE}/${BRANCH}, and push it to ${REMOTE}.`);
  console.log("The Release workflow then stages it on npm, where it waits for your 2FA approval.");
  if (!options.yes) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    // A closed stdin (no terminal, Ctrl+D) never answers the question: count it as no.
    const answer = await new Promise((resolve) => {
      prompt.once("close", () => resolve(""));
      prompt.question("Tag and push? [y/N] ").then(resolve, () => resolve(""));
    });
    prompt.close();
    if (!/^y(es)?$/i.test(answer.trim())) {
      console.log("Not tagged.");
      return;
    }
  }

  gitOrExit(["tag", "-a", tag, "-m", `fenrir-ts ${state.version}`, state.head], `\`git tag ${tag}\` failed.`);
  const push = git(["push", REMOTE, `refs/tags/${tag}`]);
  if (!push.ok) {
    git(["tag", "-d", tag]);
    fail([`\`git push ${REMOTE} ${tag}\` failed, so the local tag was deleted again. Fix the cause and run this again.\n  git: ${push.err}`]);
  }
  console.log(`Pushed ${tag}. Next: RELEASING.md, step 4 (the Release workflow stages it), then approve it on npm with 2FA.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
