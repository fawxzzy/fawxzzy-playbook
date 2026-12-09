import fs from 'node:fs';
import path from 'node:path';
import { GLOBAL_PATTERNS_RELATIVE_PATH, materializePatternFromCandidate, resolvePatternKnowledgeStore, materializeStoryFromSource, transitionPatternLifecycle } from '@zachariahredfield/playbook-engine';
import { ExitCode } from '../lib/cliContract.js';
import { emitPromotionReceipt, stageWorkflowArtifact } from '../lib/workflowPromotion.js';
import { positionalArgs } from '../lib/positionalArgs.js';
const PROMOTE_VALUE_OPTIONS = ['--reason', '--by', '--repo', '--story-id', '--pattern-id'];
const isPlaybookHomeRoot = (candidateRoot) => {
    const packageJsonPath = path.join(candidateRoot, 'package.json');
    if (!fs.existsSync(packageJsonPath))
        return false;
    try {
        const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        return typeof pkg.name === 'string' && pkg.name.toLowerCase().includes('playbook');
    }
    catch {
        return false;
    }
};
const resolvePlaybookHome = (cwd) => {
    if (process.env.PLAYBOOK_HOME && process.env.PLAYBOOK_HOME.trim()) {
        return path.resolve(cwd, process.env.PLAYBOOK_HOME.trim());
    }
    let current = path.resolve(cwd);
    while (true) {
        if (isPlaybookHomeRoot(current))
            return current;
        const parent = path.dirname(current);
        if (parent === current)
            break;
        current = parent;
    }
    return path.resolve(cwd);
};
const readOption = (args, name) => {
    const index = args.indexOf(name);
    if (index >= 0)
        return args[index + 1];
    const prefixed = args.find((arg) => arg.startsWith(`${name}=`));
    return prefixed ? prefixed.slice(name.length + 1) : undefined;
};
const print = (format, payload) => {
    if (format === 'json')
        console.log(JSON.stringify(payload, null, 2));
    else
        console.log(typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2));
};
const resolveRepoRootById = (playbookHome, cwd, repoId) => {
    const cwdName = path.basename(cwd);
    if (cwdName === repoId || path.basename(path.resolve(cwd)) === repoId) {
        return cwd;
    }
    const registryPath = path.join(playbookHome, '.playbook', 'observer', 'repos.json');
    if (!fs.existsSync(registryPath)) {
        throw new Error(`playbook promote: repo ${repoId} is not registered in ${path.relative(playbookHome, registryPath)}`);
    }
    const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
    const match = registry.repos?.find((entry) => entry.id === repoId && typeof entry.root === 'string');
    if (!match?.root) {
        throw new Error(`playbook promote: repo ${repoId} is not registered in .playbook/observer/repos.json`);
    }
    return match.root;
};
export const runPromote = (cwd, args, options) => {
    // Positionals skip option values, so `promote --format json story <ref>` reads `story` and `<ref>`.
    const positionals = positionalArgs(args, PROMOTE_VALUE_OPTIONS);
    const target = positionals[0];
    const sourceRef = positionals[1];
    const playbookHome = resolvePlaybookHome(cwd);
    const globalPatternStore = resolvePatternKnowledgeStore('global_reusable_pattern_memory', { playbookHome });
    if ((target !== 'story' && target !== 'pattern' && target !== 'pattern-retire' && target !== 'pattern-demote' && target !== 'pattern-recall' && target !== 'pattern-supersede') || (!sourceRef && !['pattern-retire', 'pattern-demote', 'pattern-recall', 'pattern-supersede'].includes(target ?? ''))) {
        print(options.format, {
            schemaVersion: '1.0',
            command: 'promote',
            error: 'Usage: playbook promote <story|pattern> <candidate-ref> [--repo <repo-id>] [--story-id <id>] [--pattern-id <id>] --json; or playbook promote pattern-(retire|demote|recall) <pattern-id> --reason <text> --json; or playbook promote pattern-supersede <pattern-id> --by <successor-pattern-id> --reason <text> --json'
        });
        return ExitCode.Failure;
    }
    try {
        if (target === 'pattern-retire' || target === 'pattern-demote' || target === 'pattern-recall' || target === 'pattern-supersede') {
            const patternId = positionals[1];
            const reason = readOption(args, '--reason') ?? `${target} requested`;
            if (!patternId)
                throw new Error(`playbook promote ${target}: missing required <pattern-id> argument`);
            const operation = target.replace('pattern-', '');
            const prepared = transitionPatternLifecycle({
                playbookHome,
                patternId,
                operation,
                reason,
                supersededByPatternId: operation === 'supersede' ? readOption(args, '--by') : undefined
            });
            const workflowKind = `promote-pattern-${operation}`;
            const promotion = stageWorkflowArtifact({
                cwd: prepared.targetRoot,
                workflowKind,
                candidateRelativePath: prepared.stagedRelativePath,
                committedRelativePath: prepared.committedRelativePath,
                artifact: prepared.artifact,
                validate: () => [],
                generatedAt: prepared.record.provenance.promoted_at,
                successSummary: prepared.outcome === 'noop' ? `${operation} no-op for pattern ${prepared.targetId}` : `${operation}d pattern ${prepared.targetId}`,
                blockedSummary: `Pattern lifecycle update blocked for ${prepared.targetId}`
            });
            const receipt = emitPromotionReceipt({
                cwd: prepared.targetRoot,
                promotionKind: 'pattern',
                workflowKind,
                sourceRef: prepared.sourceRef,
                sourceFingerprint: prepared.sourceFingerprint,
                targetArtifactPath: prepared.committedRelativePath,
                targetId: prepared.targetId,
                beforeFingerprint: prepared.beforeFingerprint,
                afterFingerprint: prepared.afterFingerprint,
                outcome: prepared.outcome,
                summary: promotion.summary,
                generatedAt: prepared.record.provenance.promoted_at,
                conflictReason: prepared.conflictReason ?? null
            });
            print(options.format, { schemaVersion: '1.0', command: `promote.pattern.${operation}`, pattern: prepared.record, outcome: prepared.outcome, promotion, receipt });
            return ExitCode.Success;
        }
        const requiredSourceRef = sourceRef;
        if (target === 'story') {
            if (!requiredSourceRef)
                throw new Error('playbook promote: missing source ref');
            const parsedRepoId = /^repo\/([^/]+)\//.exec(requiredSourceRef)?.[1];
            const repoId = readOption(args, '--repo') ?? parsedRepoId;
            if (!repoId) {
                throw new Error('playbook promote: story promotion requires --repo <repo-id> or a repo/<repo-id>/... source ref');
            }
            const targetRepoRoot = resolveRepoRootById(playbookHome, cwd, repoId);
            const sourceRepoRoot = parsedRepoId ? resolveRepoRootById(playbookHome, cwd, parsedRepoId) : undefined;
            const prepared = materializeStoryFromSource({
                sourceRef: requiredSourceRef,
                sourceRepoRoot,
                targetRepoId: repoId,
                targetStoryId: readOption(args, '--story-id'),
                targetRepoRoot,
                playbookHome
            });
            const promotion = stageWorkflowArtifact({
                cwd: prepared.targetRoot,
                workflowKind: 'promote-story',
                candidateRelativePath: prepared.stagedRelativePath,
                committedRelativePath: prepared.committedRelativePath,
                artifact: prepared.artifact,
                validate: () => [],
                generatedAt: prepared.record.provenance?.promoted_at,
                successSummary: prepared.outcome === 'noop' ? `Promotion no-op for story ${prepared.targetId}` : `Promoted ${prepared.sourceRef} to story ${prepared.targetId}`,
                blockedSummary: `Story promotion blocked for ${prepared.targetId}`
            });
            const receipt = emitPromotionReceipt({
                cwd: prepared.targetRoot,
                promotionKind: 'story',
                workflowKind: 'promote-story',
                sourceRef: prepared.sourceRef,
                sourceFingerprint: prepared.sourceFingerprint,
                targetArtifactPath: prepared.committedRelativePath,
                targetId: prepared.targetId,
                beforeFingerprint: prepared.beforeFingerprint,
                afterFingerprint: prepared.afterFingerprint,
                outcome: prepared.outcome,
                summary: prepared.outcome === 'conflict' ? `Conflict promoting ${prepared.sourceRef} to story ${prepared.targetId}` : promotion.summary,
                generatedAt: prepared.record.provenance?.promoted_at,
                conflictReason: prepared.conflictReason ?? null
            });
            print(options.format, {
                schemaVersion: '1.0',
                command: 'promote.story',
                source_ref: requiredSourceRef,
                repo_id: repoId,
                story: prepared.record,
                noop: prepared.outcome === 'noop',
                outcome: prepared.outcome,
                promotion,
                receipt
            });
            return prepared.outcome === 'conflict' ? ExitCode.Failure : ExitCode.Success;
        }
        if (!requiredSourceRef?.startsWith('global/pattern-candidates/')) {
            throw new Error('playbook promote: pattern promotion only supports global/pattern-candidates/<candidate-id> sources');
        }
        const prepared = materializePatternFromCandidate({
            sourceRef: requiredSourceRef,
            playbookHome,
            targetPatternId: readOption(args, '--pattern-id')
        });
        const promotion = stageWorkflowArtifact({
            cwd: prepared.targetRoot,
            workflowKind: 'promote-pattern',
            candidateRelativePath: prepared.stagedRelativePath,
            committedRelativePath: prepared.committedRelativePath,
            artifact: prepared.artifact,
            validate: () => [],
            generatedAt: prepared.record.provenance.promoted_at,
            successSummary: prepared.outcome === 'noop' ? `Promotion no-op for pattern ${prepared.targetId}` : `Promoted ${prepared.sourceRef} to pattern ${prepared.targetId}`,
            blockedSummary: `Pattern promotion blocked for ${prepared.targetId}`
        });
        const receipt = emitPromotionReceipt({
            cwd: prepared.targetRoot,
            promotionKind: 'pattern',
            workflowKind: 'promote-pattern',
            sourceRef: prepared.sourceRef,
            sourceFingerprint: prepared.sourceFingerprint,
            targetArtifactPath: prepared.committedRelativePath,
            targetId: prepared.targetId,
            beforeFingerprint: prepared.beforeFingerprint,
            afterFingerprint: prepared.afterFingerprint,
            outcome: prepared.outcome,
            summary: prepared.outcome === 'conflict' ? `Conflict promoting ${prepared.sourceRef} to pattern ${prepared.targetId}` : promotion.summary,
            generatedAt: prepared.record.provenance.promoted_at,
            conflictReason: prepared.conflictReason ?? null
        });
        print(options.format, {
            schemaVersion: '1.0',
            command: 'promote.pattern',
            source_ref: sourceRef,
            pattern: prepared.record,
            noop: prepared.outcome === 'noop',
            outcome: prepared.outcome,
            artifact_path: GLOBAL_PATTERNS_RELATIVE_PATH,
            scope_metadata: {
                scope: globalPatternStore.scope,
                canonical_artifact_path: globalPatternStore.canonicalRelativePath,
                compat_artifact_paths: globalPatternStore.compatibilityRelativePaths,
                resolved_from: globalPatternStore.resolvedFrom
            },
            promotion,
            receipt
        });
        return prepared.outcome === 'conflict' ? ExitCode.Failure : ExitCode.Success;
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        print(options.format, { schemaVersion: '1.0', command: 'promote', error: message });
        return ExitCode.Failure;
    }
};
//# sourceMappingURL=promote.js.map