# Index module roots and test roots

By default, `pnpm playbook index` finds modules in `src/features/*`, `src/*` and workspace packages
(`packages/*` with a `package.json`). Some repositories keep their code elsewhere, for example
`ops/*`, `apps/*` and `packages/*` folders without manifests. For those repositories, two opt-in keys in
`playbook.config.json` tell the indexer where modules and tests live.

```json
{
  "index": {
    "moduleRoots": ["apps/*", "ops/*", "packages/*"],
    "testRoots": ["tests"]
  }
}
```

When neither key is set, or both lists are empty, the index is byte-identical to the default output.

## `index.moduleRoots`

A list of repo-relative folder globs. Every folder that matches is one module.

- **Matching:** globs are matched one path segment at a time (`*`, `?`, `[...]`, `{a,b}`). `**` is
  rejected: list each depth you want, for example `"apps/*"` and `"apps/*/*"`. Wildcards never match
  dot folders or `node_modules`; a literal segment such as `ops/.cache` can still name one.
- **Ignore rules:** folders matched by `.playbookignore` are not modules, and ignored files inside a
  module are not scanned.
- **Names:** a module is named after its folder (`ops/memory` becomes `memory`). When two matched
  folders share a folder name, every module with that name uses its full repo-relative path instead
  (`apps/memory` and `ops/memory`).
- **Path field:** each module in `.playbook/repo-index.json` gets a `path` field with its folder. The field
  is present only in this mode.
- **Replaces default detection:** when `moduleRoots` is non-empty, it replaces `src/*` and workspace
  module detection. To keep `src/*` modules, add `"src/*"` to the list. Workspace topology
  (`workspace`) and the top-level manifest/import `dependencies` list are still computed as before.
- **Nested roots:** a folder can be both a module and contain modules (`["ops", "ops/*"]`). Each file belongs
  to the deepest matching folder.
- **Rejected entries:** an entry that is empty or `.`, absolute, contains `.` or `..` segments, starts a
  segment with `!` (use `.playbookignore` to exclude folders) or uses `**` fails `playbook index` with an
  `invalid index.moduleRoots entry` error. A non-array value fails too.

### Dependency edges

Edges come from relative specifiers (`./...`, `../...`) in `import ... from`, side-effect `import '...'`,
dynamic `import('...')`, `export ... from` and CommonJS `require('...')` calls in `.ts`, `.tsx`, `.js`,
`.jsx`, `.mjs` and `.cjs` files. The resolved target path is mapped to the module whose folder owns it;
an edge is recorded when that module differs from the importing one.

Not mapped:

- package names (`chalk`, `@scope/pkg`) and path aliases (`@/lib`), because they need a resolver;
- Python and every other non-JavaScript language. A Python-only folder is still a module (so `graph
  impact <file>`, `query impact` and digests work for it), but it has no import edges.

## `index.testRoots`

A list of repo-relative folder globs, using the same matching and ignore rules as `moduleRoots`. It
changes only `tests_present` in the index. A module counts as tested when, for some matched test
folder:

- the test folder's own name equals the module's folder name (for example `testRoots: ["tests/*"]`
  matches `tests/doctor` to `ops/doctor`), or
- the test folder contains a subfolder named after the module folder (`tests/doctor`), or
- the test folder contains the module's mirrored path (`tests/ops/doctor`).

Individual test files are not mapped to modules: a flat `tests/test_doctor.py` does not mark
`doctor` as tested. The default checks (`<module>/tests`, `<module>/test`, `<module>/__tests__`, top-level
`tests/<name>` and `test/<name>`, and the existing `src` and workspace checks) still apply.

`testRoots` also works without `moduleRoots`. In that case it can only turn `tests_present` from
`false` to `true`; it never turns it off.

## Commands that use module folders

The indexed folder of each module (its `path`, or else `src/features/<name>`, `src/<name>` or the
workspace path) is used by:

- `pnpm playbook graph impact <file>`: resolves a file to its owning module, including
  `src/features/<name>/...` paths and `index.moduleRoots` folders;
- `pnpm playbook ask --diff-context` and `pnpm playbook analyze-pr`: map changed files to modules
  through the same folders. Workspace packages keep their historical `src/<name>` mapping there;
- module context digests (`.playbook/context/modules/*.json`): the file count and representative files
  come from the module's folder. Digest file names replace `/` with `__` for path-qualified names.

A file belongs to the module whose folder is the longest prefix of it. A module from `index.moduleRoots`
is owned only by its own `path`: the implicit `src/<name>` convention does not also claim files for it,
so `src/memory/x.ts` is not mapped to an `ops/memory` module.

## Known limits

- Docs and test hints in module digests still search `docs/` and `packages/` by module name.
- Large trees are scanned once per module for docs and tests; keep heavy generated folders in
  `.playbookignore`.
- `testRoots` match a test folder to a module by folder name, so two path-qualified modules that share a
  folder name are both marked tested by one `tests/<name>` folder.
- Literal (non-wildcard) segments are checked with the file system, which ignores case on Windows and
  macOS; write segments in the exact on-disk case so results match Linux CI. A segment containing any of
  `* ? [ ] { } ( ) ! + @` is matched as a glob pattern, so a folder whose name contains those characters (for example `[id]`) cannot
  be named literally; use a parent wildcard such as `app/*` instead.
