import { exportPatternTransferPackage, findCanonicalPatternKnowledge, importPatternTransferPackage, listTopPatterns, PATTERN_TRANSFER_PACKAGES_RELATIVE_DIR, promotePatternCandidate, readPromotedPatternsWithSources, scorePatternGraph } from '@zachariahredfield/playbook-engine';
import { emitJsonOutput } from '../lib/jsonArtifact.js';
import { ExitCode } from '../lib/cliContract.js';
import { positionalArgs, withoutFirstPositional } from '../lib/positionalArgs.js';
import { findPatternNode, findRelatedPatterns, readContractPatternGraph, patternKnowledgeStoreExists, PATTERN_KNOWLEDGE_STORE_RELATIVE_PATH, readPatternKnowledgeGraph, summarizePatternLayers } from './patterns/graph.js';
import { runPatternsOutcomes } from './patterns/outcomes.js';
import { runPatternsDoctrineCandidates } from './patterns/doctrineCandidates.js';
import { runPatternsAntiPatterns } from './patterns/antiPatterns.js';
import { runPatternsCrossRepo, runPatternsGeneralized, runPatternsPortability, runPatternsRepoDelta } from './patterns/crossRepo.js';
import { runPatternsCandidates } from './patterns/candidates/index.js';
import { runPatternsProposals } from './patterns/proposals.js';
import { runPatternsConvergence } from './patterns/convergence.js';
import { runPatternsCsia } from './patterns/csia.js';
import { runPatternsVerta } from './patterns/verta.js';
const readOptionValue = (args, flag) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
};
// patterns options (all subcommands) whose next argument is a value: never the subcommand or an id.
const PATTERNS_VALUE_OPTIONS = [
    '--limit', '--pattern', '--target-repo', '--risk-class', '--sanitization-status', '--target-tag', '--file', '--repo', '--repo-tag',
    '--id', '--decision', '--intent', '--constraint', '--resolution', '--min-confidence', '--left', '--right', '--from', '--regime',
    '--primitive', '--proposal', '--target'
];
const emitError = (cwd, options, message) => {
    if (options.format === 'json') {
        emitJsonOutput({ cwd, command: 'patterns', payload: { schemaVersion: '1.0', command: 'patterns', error: message }, outFile: options.outFile });
    }
    else {
        console.error(message);
    }
    return ExitCode.Failure;
};
const printHelp = () => {
    console.log('playbook patterns subcommands: list | show <id> | related <id> | layers | score | top [--limit <n>] | outcomes <patternId> | doctrine-candidates | candidates [show <id>|unmatched|link|cross-repo|generalized|portability] | anti-patterns | proposals | convergence [--intent <value>] [--constraint <value>] [--resolution <value>] [--min-confidence <n>] | transfer export --pattern <id> --target-repo <repo-id> [--risk-class <level>] [--sanitization-status <status>] | transfer import --file <path> --repo <repo-id> [--repo-tag <tag>] | cross-repo [--repo <path-or-slug>] | portability | generalized | repo-delta --left <repoId> --right <repoId> | promote --id <pattern-id> --decision approve|reject | csia [--from <path>] [--regime <id>] [--primitive compute|simulate|interpret|adapt] | verta [gate --file <candidate-record.json>]');
};
const runScore = (cwd, options) => {
    const graph = readContractPatternGraph(cwd);
    const scored = scorePatternGraph(graph);
    const payload = { schemaVersion: '1.0', command: 'patterns', action: 'score', graph: scored };
    if (options.format === 'json') {
        emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
        return ExitCode.Success;
    }
    if (!options.quiet) {
        console.log('Pattern attractor scores computed.');
        for (const pattern of scored.patterns) {
            const latest = pattern.scores[pattern.scores.length - 1];
            console.log(`${pattern.id}: ${latest?.value ?? 0} (${pattern.status})`);
        }
    }
    return ExitCode.Success;
};
const runTop = (cwd, commandArgs, options) => {
    const graph = readContractPatternGraph(cwd);
    const limitRaw = readOptionValue(commandArgs, '--limit');
    const parsedLimit = limitRaw ? Number.parseInt(limitRaw, 10) : 5;
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 5;
    const top = listTopPatterns(graph, limit);
    const payload = { schemaVersion: '1.0', command: 'patterns', action: 'top', limit, patterns: top };
    if (options.format === 'json') {
        emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
        return ExitCode.Success;
    }
    if (!options.quiet) {
        console.log(`Top ${limit} patterns by attractor score`);
        console.log('────────────────────────────────');
        for (const pattern of top) {
            const latest = pattern.scores[pattern.scores.length - 1];
            console.log(`${pattern.id}: ${latest?.value ?? 0} (${pattern.status})`);
        }
    }
    return ExitCode.Success;
};
const runTransfer = (cwd, commandArgs, options) => {
    const action = positionalArgs(commandArgs, PATTERNS_VALUE_OPTIONS)[1];
    if (action === 'export') {
        const patternId = readOptionValue(commandArgs, '--pattern');
        const targetRepo = readOptionValue(commandArgs, '--target-repo');
        const riskClass = (readOptionValue(commandArgs, '--risk-class') ?? 'medium');
        const sanitizationStatus = (readOptionValue(commandArgs, '--sanitization-status') ?? 'needs-review');
        const repoTags = commandArgs.flatMap((arg, index) => arg === '--target-tag' ? [commandArgs[index + 1]] : []).filter(Boolean);
        if (!patternId || !targetRepo)
            return emitError(cwd, options, 'playbook patterns transfer export: requires --pattern <id> and --target-repo <repo-id>.');
        const result = exportPatternTransferPackage({ playbookHome: cwd, patternId, targetRepoId: targetRepo, targetTags: repoTags, riskClass, sanitizationStatus });
        const payload = { schemaVersion: '1.0', command: 'patterns', action: 'transfer-export', artifact_dir: PATTERN_TRANSFER_PACKAGES_RELATIVE_DIR, package_path: result.packagePath, package: result.package };
        if (options.format === 'json') {
            emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
            return ExitCode.Success;
        }
        if (!options.quiet)
            console.log(JSON.stringify(payload, null, 2));
        return ExitCode.Success;
    }
    if (action === 'import') {
        const file = readOptionValue(commandArgs, '--file');
        const repoId = readOptionValue(commandArgs, '--repo');
        const repoTags = commandArgs.flatMap((arg, index) => arg === '--repo-tag' ? [commandArgs[index + 1]] : []).filter(Boolean);
        if (!file || !repoId)
            return emitError(cwd, options, 'playbook patterns transfer import: requires --file <path> and --repo <repo-id>.');
        const result = importPatternTransferPackage(cwd, file, repoId, repoTags);
        const payload = { schemaVersion: '1.0', command: 'patterns', action: 'transfer-import', import: result };
        if (options.format === 'json') {
            emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
            return ExitCode.Success;
        }
        if (!options.quiet)
            console.log(JSON.stringify(payload, null, 2));
        return ExitCode.Success;
    }
    return emitError(cwd, options, 'playbook patterns transfer: use export or import.');
};
const runPromote = (cwd, commandArgs, options) => {
    const id = readOptionValue(commandArgs, '--id');
    const decisionRaw = readOptionValue(commandArgs, '--decision');
    if (!id || !decisionRaw || !['approve', 'reject'].includes(decisionRaw)) {
        return emitError(cwd, options, 'playbook patterns promote: requires --id <pattern-id> and --decision approve|reject.');
    }
    const reviewRecord = promotePatternCandidate(cwd, { id, decision: decisionRaw });
    const canonicalKnowledge = decisionRaw === 'approve' ? findCanonicalPatternKnowledge(cwd, id) : null;
    const payload = { schemaVersion: '1.0', command: 'patterns', action: 'promote', reviewRecord, canonicalKnowledge };
    if (options.format === 'json') {
        emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
        return ExitCode.Success;
    }
    if (!options.quiet) {
        console.log(`Pattern ${id} ${decisionRaw}d.`);
        if (canonicalKnowledge) {
            console.log(`Canonical knowledge: ${canonicalKnowledge.knowledgeId} in ${canonicalKnowledge.artifactPath} (see \`playbook patterns list\`).`);
        }
    }
    return ExitCode.Success;
};
export const runPatterns = async (cwd, commandArgs, options) => {
    try {
        // Positionals skip option values, so `patterns --format json show <id>` reads `show` and `<id>`.
        const positionals = positionalArgs(commandArgs, PATTERNS_VALUE_OPTIONS);
        const subcommand = commandArgs[0] === '--help' || commandArgs[0] === '-h' ? commandArgs[0] : positionals[0];
        // The subcommand's own arguments, keeping options given before the subcommand.
        const subcommandArgs = withoutFirstPositional(commandArgs, PATTERNS_VALUE_OPTIONS);
        if (!subcommand || subcommand === '--help' || subcommand === '-h') {
            if (options.format === 'json') {
                emitJsonOutput({
                    cwd,
                    command: 'patterns',
                    payload: {
                        schemaVersion: '1.0',
                        command: 'patterns',
                        subcommands: ['list', 'show', 'related', 'layers', 'score', 'top', 'outcomes', 'doctrine-candidates', 'candidates', 'anti-patterns', 'proposals', 'convergence', 'transfer', 'cross-repo', 'portability', 'generalized', 'repo-delta', 'promote', 'csia', 'verta']
                    },
                    outFile: options.outFile
                });
            }
            else {
                printHelp();
            }
            return ExitCode.Success;
        }
        if (subcommand === 'promote') {
            return runPromote(cwd, commandArgs, options);
        }
        if (subcommand === 'score') {
            return runScore(cwd, options);
        }
        if (subcommand === 'top') {
            return runTop(cwd, commandArgs, options);
        }
        if (subcommand === 'outcomes') {
            return runPatternsOutcomes(cwd, commandArgs, options);
        }
        if (subcommand === 'doctrine-candidates') {
            return runPatternsDoctrineCandidates(cwd, options);
        }
        if (subcommand === 'candidates') {
            return runPatternsCandidates(cwd, subcommandArgs, options);
        }
        if (subcommand === 'anti-patterns') {
            return runPatternsAntiPatterns(cwd, options);
        }
        if (subcommand === 'proposals') {
            return runPatternsProposals(cwd, subcommandArgs, options);
        }
        if (subcommand === 'convergence') {
            return runPatternsConvergence(cwd, subcommandArgs, options);
        }
        if (subcommand === 'transfer') {
            return runTransfer(cwd, commandArgs, options);
        }
        if (subcommand === 'cross-repo') {
            return runPatternsCrossRepo(cwd, commandArgs, options);
        }
        if (subcommand === 'portability') {
            return runPatternsPortability(cwd, commandArgs, options);
        }
        if (subcommand === 'generalized') {
            return runPatternsGeneralized(cwd, options);
        }
        if (subcommand === 'repo-delta') {
            return runPatternsRepoDelta(cwd, commandArgs, options);
        }
        if (subcommand === 'csia') {
            return runPatternsCsia(cwd, commandArgs, options);
        }
        if (subcommand === 'verta') {
            return runPatternsVerta(cwd, subcommandArgs, options);
        }
        if (subcommand === 'list') {
            // Legacy .playbook/patterns-promoted.json entries not in the canonical store (in any status), through the same
            // fallback view `query promoted-patterns`, convergence and ask use.
            const promotedView = readPromotedPatternsWithSources(cwd);
            const legacyPatterns = promotedView.legacyPatterns;
            const legacyFields = legacyPatterns.length > 0 ? { legacyPromotedPatterns: legacyPatterns, deprecation: promotedView.artifact.deprecation } : {};
            const printLegacy = () => {
                if (legacyPatterns.length === 0)
                    return;
                console.log('Legacy promoted patterns (.playbook/patterns-promoted.json, read as a fallback)');
                for (const pattern of legacyPatterns)
                    console.log(`${pattern.id} (${pattern.canonicalPatternName})`);
                console.log(promotedView.artifact.deprecation);
            };
            if (!patternKnowledgeStoreExists(cwd)) {
                // A repo with nothing promoted yet is a normal state, not an error.
                const message = `No promoted patterns yet: ${PATTERN_KNOWLEDGE_STORE_RELATIVE_PATH} does not exist. A human promotes with "playbook memory promote <candidate-id>" or "playbook patterns promote --id <id> --decision approve".`;
                if (options.format === 'json') {
                    const payload = legacyPatterns.length > 0
                        ? { schemaVersion: '1.0', command: 'patterns', action: 'list', patterns: [], ...legacyFields }
                        : { schemaVersion: '1.0', command: 'patterns', action: 'list', patterns: [], message };
                    emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
                }
                else if (!options.quiet) {
                    if (legacyPatterns.length > 0)
                        printLegacy();
                    else
                        console.log(message);
                }
                return ExitCode.Success;
            }
            const listGraph = readPatternKnowledgeGraph(cwd);
            const payload = { schemaVersion: '1.0', command: 'patterns', action: 'list', patterns: listGraph.nodes, ...legacyFields };
            if (options.format === 'json') {
                emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
            }
            else {
                console.log('Pattern Knowledge Graph Nodes');
                console.log('─────────────────────────────');
                for (const pattern of listGraph.nodes) {
                    console.log(`${pattern.knowledgeId} (${pattern.status})`);
                }
                printLegacy();
            }
            return ExitCode.Success;
        }
        const graph = readPatternKnowledgeGraph(cwd);
        if (subcommand === 'show') {
            const id = positionals[1];
            if (!id) {
                return emitError(cwd, options, 'playbook patterns show: requires <id>.');
            }
            const pattern = findPatternNode(graph, id);
            const payload = { schemaVersion: '1.0', command: 'patterns', action: 'show', pattern };
            if (options.format === 'json') {
                emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
            }
            else {
                console.log(`Pattern ${pattern.knowledgeId}`);
                console.log('────────────────');
                console.log(`Title: ${pattern.title}`);
                console.log(`Status: ${pattern.status}`);
                console.log(`Module: ${pattern.module}`);
                console.log(`Rule: ${pattern.ruleId}`);
                console.log(`Failure shape: ${pattern.failureShape}`);
            }
            return ExitCode.Success;
        }
        if (subcommand === 'related') {
            const id = positionals[1];
            if (!id) {
                return emitError(cwd, options, 'playbook patterns related: requires <id>.');
            }
            findPatternNode(graph, id);
            const related = findRelatedPatterns(graph, id);
            const payload = { schemaVersion: '1.0', command: 'patterns', action: 'related', id, related };
            if (options.format === 'json') {
                emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
            }
            else {
                console.log(`Patterns related to ${id}`);
                console.log('────────────────────────');
                for (const entry of related) {
                    console.log(`${entry.relation}: ${entry.pattern.knowledgeId}`);
                }
            }
            return ExitCode.Success;
        }
        if (subcommand === 'layers') {
            const layers = summarizePatternLayers(graph);
            const payload = { schemaVersion: '1.0', command: 'patterns', action: 'layers', layers };
            if (options.format === 'json') {
                emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
            }
            else {
                console.log('Pattern Graph Layers');
                console.log('────────────────────');
                for (const [layer, values] of Object.entries(layers)) {
                    console.log(layer);
                    for (const value of values) {
                        console.log(`  ${value.value}: ${value.count}`);
                    }
                }
            }
            return ExitCode.Success;
        }
        return emitError(cwd, options, 'playbook patterns: unsupported subcommand. Use list, show <id>, related <id>, layers, score, top [--limit <n>], outcomes <patternId>, doctrine-candidates, candidates [show <id>|unmatched|link|cross-repo|generalized|portability], anti-patterns, proposals, convergence [--intent <value>] [--constraint <value>] [--resolution <value>] [--min-confidence <n>], transfer export|import, cross-repo [--repo <path-or-slug>], portability, generalized, repo-delta --left <repoId> --right <repoId>, promote --id <pattern-id> --decision approve|reject, csia [--from <path>] [--regime <id>] [--primitive compute|simulate|interpret|adapt], or verta [gate --file <candidate-record.json>].');
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return emitError(cwd, options, message);
    }
};
//# sourceMappingURL=patterns.js.map