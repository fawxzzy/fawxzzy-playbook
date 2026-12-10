const fs = require('node:fs');

// `playbook <command> --out <file>` writes `{ artifact, version, generated_at, checksum, data }` with the command's
// JSON result in `data` (packages/engine/src/artifacts/artifactIO.ts). CI readers take the result from `data`, and
// still accept a bare result (older artifacts, files written by these scripts). Same shape test as the engine's
// parseEnvelope, so a bare result that happens to carry `artifact` or `data` keys is not mistaken for an envelope.
function isArtifactEnvelope(payload) {
  return Boolean(
    payload &&
      typeof payload === 'object' &&
      typeof payload.artifact === 'string' &&
      typeof payload.version === 'number' &&
      typeof payload.generated_at === 'string' &&
      typeof payload.checksum === 'string' &&
      payload.data &&
      typeof payload.data === 'object' &&
      !Array.isArray(payload.data)
  );
}

function unwrapArtifactEnvelope(payload) {
  return isArtifactEnvelope(payload) ? payload.data : payload;
}

/** The command result in a JSON file (`--out` envelope unwrapped), or null when the path is unset or missing. */
function readArtifactJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return unwrapArtifactEnvelope(JSON.parse(fs.readFileSync(filePath, 'utf8')));
}

module.exports = {
  isArtifactEnvelope,
  unwrapArtifactEnvelope,
  readArtifactJsonIfExists,
};
