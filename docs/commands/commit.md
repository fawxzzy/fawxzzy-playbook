# `pnpm playbook commit`

Atomically run release sync, stage all changes, and execute `git commit`.

## Usage

- `pnpm playbook commit -m "chore: update"`
- `pnpm playbook commit --help`

## Behavior

Runs three steps in order and stops at the first one that fails:

1. `playbook release sync` (see [`release.md`](./release.md)), run by re-entering the same CLI entry with `node`.
2. `git add -A`: **stages every change in the working tree, including unrelated and untracked files.** It does not stage by name.
3. `git commit <args>`: the arguments after `commit` are passed through to `git commit` (for example `-m <message>`), except Playbook's own global flags, which git would reject: `--json`, `--ci`, `--explain`, `--format <value>` and `--out <value>` (also in the `--format=<value>` / `--out=<value>` form). `--quiet` is passed through, because `git commit --quiet` means the same thing. Arguments are read the way git reads them, so a git option's value is never taken for a Playbook flag: `-m "--json"`, a short cluster such as `-am "--json"`, `--message=--json`, an abbreviated long option such as `--mess "--json"` (git accepts any unambiguous prefix; a prefix that could also name a value option, such as `--d`, is treated as one, and git rejects it as ambiguous) and everything after `--` (pathspecs) reach git unchanged.

Notes:

- Exit code: `0` when all three steps succeed, `1` when any of them fails (the failing step's own output is shown, or `playbook commit: could not start <command>: <reason>` when a step could not be launched, for example when `git` is not on `PATH`). `--help` exits `0`.
- Step 1 runs the CLI that is already running, so it works in any repository where Playbook is installed; no `playbook` package script is needed.
- Because step 2 stages everything, review `git status` first, or stage and commit named files with plain `git` when the working tree holds unrelated changes. `release sync` itself can rewrite `docs/CHANGELOG.md` and `packages/**/package.json` (the artifacts the help text lists as owned by this command).
- `commit` takes no `--json` output; the child processes print directly to the terminal.

See also: [`release.md`](./release.md).
