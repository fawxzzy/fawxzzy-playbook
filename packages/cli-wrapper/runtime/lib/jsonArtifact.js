import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const toAbsoluteOutputPath = (cwd, outFile) => (path.isAbsolute(outFile) ? outFile : path.join(cwd, outFile));
// UTF-16 code-unit order, never `localeCompare`: the engine recomputes the envelope checksum when it reads the
// artifact, so key order must be identical on every machine. Mirrors `compareCodeUnits` in the engine.
const compareCodeUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const canonicalize = (value) => {
    if (Array.isArray(value)) {
        return value.map((entry) => canonicalize(entry));
    }
    if (value && typeof value === 'object') {
        const record = value;
        const keys = Object.keys(record).sort(compareCodeUnits);
        const normalized = {};
        for (const key of keys) {
            const entry = canonicalize(record[key]);
            if (entry !== undefined) {
                normalized[key] = entry;
            }
        }
        return normalized;
    }
    if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol') {
        return undefined;
    }
    return value;
};
const stableSerialize = (value) => JSON.stringify(canonicalize(value));
const computeChecksum = (value) => createHash('sha256').update(stableSerialize(value), 'utf8').digest('hex');
const stringifyDeterministic = (value) => `${JSON.stringify(canonicalize(value), null, 2)}\n`;
const inferArtifact = (targetPath, payload) => {
    if (payload.command === 'plan')
        return 'playbook.plan';
    if (payload.command === 'verify')
        return 'playbook.findings';
    if (payload.command === 'index')
        return 'playbook.index';
    const base = path.basename(targetPath).toLowerCase();
    if (base.includes('plan'))
        return 'playbook.plan';
    if (base.includes('findings') || base.includes('verify'))
        return 'playbook.findings';
    if (base.includes('index'))
        return 'playbook.index';
    return 'playbook.artifact';
};
const writeArtifactPath = (targetPath, payload, envelope = true) => {
    const artifactPayload = envelope
        ? {
            artifact: inferArtifact(targetPath, payload),
            version: 1,
            generated_at: new Date().toISOString(),
            checksum: computeChecksum(payload),
            data: payload
        }
        : payload;
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tempPath = path.join(path.dirname(targetPath), `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tempPath, stringifyDeterministic(artifactPayload), 'utf8');
    try {
        fs.renameSync(tempPath, targetPath);
    }
    catch (error) {
        // A failed rename (target is a directory, locked, read-only) must not leave the temp file behind.
        fs.rmSync(tempPath, { force: true });
        throw error;
    }
    return targetPath;
};
export const writeJsonArtifact = (cwd, outFile, payload, command) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error(`playbook ${command}: JSON artifact payload must be an object.`);
    }
    const targetPath = toAbsoluteOutputPath(cwd, outFile);
    try {
        return writeArtifactPath(targetPath, payload, true);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`playbook ${command}: failed to write JSON artifact to ${targetPath}: ${message}`);
    }
};
export const writeJsonArtifactAbsolute = (targetPath, payload, command, options) => {
    try {
        return writeArtifactPath(targetPath, payload, options?.envelope ?? true);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`playbook ${command}: failed to write JSON artifact to ${targetPath}: ${message}`);
    }
};
/** Text mode: write the command's JSON document to `--out` when given, without printing it. */
export const writeRequestedJsonArtifact = (options) => {
    if (options.outFile) {
        writeJsonArtifact(options.cwd, options.outFile, options.payload, options.command);
    }
};
// Failed --out targets (absolute path -> message) not yet taken by main.ts. They only decide whether a failure is
// printed again; they never gate a write, so a failure in one call cannot skip a later call's write.
const jsonOutputWriteFailures = new Map();
/** The first `--out` write failure emitJsonOutput already reported on stderr, if any; reading it clears all. main.ts exits non-zero on it. */
export const takeJsonOutputWriteFailure = () => {
    const [failure] = jsonOutputWriteFailures.values();
    jsonOutputWriteFailures.clear();
    return failure;
};
/**
 * JSON mode: print the payload on stdout, then write it to `--out` when given. stdout comes first so a failed
 * write never loses the result. A write failure is recorded instead of thrown (a throw sent callers into their
 * catch block, which wrote the error payload to the same path a second time) and reported on stderr once per
 * target path; every call still attempts its own write.
 */
export const emitJsonOutput = (options) => {
    console.log(JSON.stringify(options.payload, null, 2));
    if (!options.outFile) {
        return;
    }
    try {
        writeJsonArtifact(options.cwd, options.outFile, options.payload, options.command);
    }
    catch (error) {
        const targetPath = toAbsoluteOutputPath(options.cwd, options.outFile);
        if (jsonOutputWriteFailures.has(targetPath))
            return;
        const message = error instanceof Error ? error.message : String(error);
        jsonOutputWriteFailures.set(targetPath, message);
        console.error(message);
    }
};
//# sourceMappingURL=jsonArtifact.js.map