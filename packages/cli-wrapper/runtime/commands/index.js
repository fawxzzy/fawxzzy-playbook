import { parseOverrideArgs } from "../lib/changeLevelOverride.js";
import { commandMetadata } from "../lib/commandMetadata.js";
import { ExitCode } from "../lib/cliContract.js";
import { firstPositionalArg, positionalArgs, withoutFirstPositional } from "../lib/positionalArgs.js";
import { unsupportedSubcommandOutMessage } from "../lib/outOption.js";
const parseFlag = (allArgs, flag) => allArgs.includes(flag);
const parseOptionValue = (allArgs, name) => {
    const index = allArgs.indexOf(name);
    return index >= 0 && allArgs[index + 1]
        ? String(allArgs[index + 1])
        : undefined;
};
const parseOptionValues = (allArgs, name) => {
    const values = [];
    for (let index = 0; index < allArgs.length; index += 1) {
        if (allArgs[index] !== name) {
            continue;
        }
        const value = allArgs[index + 1];
        if (value) {
            values.push(String(value));
        }
    }
    return values.length > 0 ? values : undefined;
};
const parseLearnDiffContext = (allArgs) => {
    if (allArgs.includes("--no-diff-context")) {
        return false;
    }
    return true;
};
const parseAnalyzePrFormat = (allArgs, globalFormat) => {
    if (globalFormat === "json") {
        return "json";
    }
    const format = parseOptionValue(allArgs, "--format");
    if (format === "github-comment") {
        return "github-comment";
    }
    if (format === "github-review") {
        return "github-review";
    }
    return format === "json" ? "json" : "text";
};
const parseReviewPrFormat = (allArgs, globalFormat) => {
    if (globalFormat === "json") {
        return "json";
    }
    const format = parseOptionValue(allArgs, "--format");
    if (format === "github-comment") {
        return "github-comment";
    }
    return format === "json" ? "json" : "text";
};
const parseVerifyFormat = (allArgs, globalFormat) => {
    if (globalFormat === "json") {
        return "json";
    }
    return parseOptionValue(allArgs, "--format") === "sarif" ? "sarif" : "text";
};
const parseOrchestrateArtifactFormat = (allArgs, globalFormat) => {
    if (globalFormat === "json") {
        return "json";
    }
    const format = parseOptionValue(allArgs, "--format");
    if (format === "md" || format === "json" || format === "both") {
        return format;
    }
    return "both";
};
const commandRunners = {
    demo: async ({ cwd, format, quiet }) => {
        const { runDemo } = await import("./demo.js");
        return runDemo(cwd, { format, quiet });
    },
    init: async ({ cwd, commandArgs, format, quiet, ci }) => {
        const { runInit } = await import("./init.js");
        return runInit(cwd, {
            format,
            quiet,
            ci,
            force: parseFlag(commandArgs, "--force"),
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
        });
    },
    analyze: async ({ cwd, ci, explain, format, quiet }) => {
        const { runAnalyze } = await import("./analyze.js");
        return runAnalyze(cwd, { ci, explain, format, quiet });
    },
    pilot: async ({ cwd, commandArgs, format, quiet }) => {
        const { runPilot } = await import("./pilot.js");
        return runPilot(cwd, {
            format,
            quiet,
            repo: parseOptionValue(commandArgs, "--repo"),
        });
    },
    ignore: async ({ cwd, commandArgs, format, quiet }) => {
        const { runIgnore } = await import("./ignore.js");
        return runIgnore(cwd, commandArgs, { format, quiet });
    },
    'test-triage': async ({ cwd, commandArgs, format, quiet }) => {
        const { runTestTriage } = await import("./testTriage.js");
        return runTestTriage(cwd, {
            format,
            quiet,
            input: parseOptionValue(commandArgs, '--input'),
            outFile: parseOptionValue(commandArgs, '--out'),
            help: parseFlag(commandArgs, '--help') || parseFlag(commandArgs, '-h')
        });
    },
    'test-fix-plan': async ({ cwd, commandArgs, format, quiet }) => {
        const { runTestFixPlan } = await import("./testFixPlan.js");
        return runTestFixPlan(cwd, {
            format,
            quiet,
            fromTriage: parseOptionValue(commandArgs, '--from-triage'),
            outFile: parseOptionValue(commandArgs, '--out'),
            help: parseFlag(commandArgs, '--help') || parseFlag(commandArgs, '-h')
        });
    },
    'test-autofix': async ({ cwd, commandArgs, format, quiet }) => {
        const { runTestAutofix } = await import("./testAutofix.js");
        return runTestAutofix(cwd, {
            format,
            quiet,
            input: parseOptionValue(commandArgs, '--input'),
            outFile: parseOptionValue(commandArgs, '--out'),
            dryRun: parseFlag(commandArgs, '--dry-run'),
            confidenceThreshold: parseOptionValue(commandArgs, '--confidence-threshold') ? Number(parseOptionValue(commandArgs, '--confidence-threshold')) : undefined,
            help: parseFlag(commandArgs, '--help') || parseFlag(commandArgs, '-h')
        });
    },
    'remediation-status': async ({ cwd, commandArgs, format, quiet }) => {
        const { runRemediationStatus } = await import("./remediationStatus.js");
        return runRemediationStatus(cwd, {
            format,
            quiet,
            latestResultPath: parseOptionValue(commandArgs, '--latest-result'),
            historyPath: parseOptionValue(commandArgs, '--history'),
            outFile: parseOptionValue(commandArgs, '--out'),
            help: parseFlag(commandArgs, '--help') || parseFlag(commandArgs, '-h')
        });
    },
    failure: async ({ cwd, commandArgs, format, quiet }) => {
        const { runFailure } = await import("./failure.js");
        return runFailure(cwd, commandArgs, {
            format,
            quiet,
            input: parseOptionValue(commandArgs, '--input'),
            outFile: parseOptionValue(commandArgs, '--out'),
            failureId: parseOptionValue(commandArgs, '--failure'),
            help: parseFlag(commandArgs, '--help') || parseFlag(commandArgs, '-h')
        });
    },
    rendezvous: async ({ cwd, commandArgs, format, quiet }) => {
        const { runRendezvous } = await import("./rendezvous.js");
        return runRendezvous(cwd, commandArgs, {
            format,
            quiet,
            help: parseFlag(commandArgs, '--help') || parseFlag(commandArgs, '-h')
        });
    },
    interop: async ({ cwd, commandArgs, format, quiet }) => {
        const { runInterop } = await import("./interop.js");
        return runInterop(cwd, commandArgs, {
            format,
            quiet,
            help: parseFlag(commandArgs, '--help') || parseFlag(commandArgs, '-h')
        });
    },
    "analyze-pr": async ({ cwd, commandArgs, format, quiet }) => {
        const { runAnalyzePr } = await import("./analyzePr.js");
        return runAnalyzePr(cwd, commandArgs, {
            format: parseAnalyzePrFormat(commandArgs, format),
            quiet,
            baseRef: parseOptionValue(commandArgs, "--base"),
        });
    },
    "review-pr": async ({ cwd, commandArgs, format, quiet }) => {
        const { runReviewPr } = await import("./reviewPr.js");
        return runReviewPr(cwd, {
            format: parseReviewPrFormat(commandArgs, format),
            quiet,
            baseRef: parseOptionValue(commandArgs, "--base"),
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
        });
    },
    verify: async ({ cwd, args, commandArgs, ci, explain, format, quiet }) => {
        const { runVerify } = await import("./verify.js");
        return runVerify(cwd, {
            ci,
            explain,
            format: parseVerifyFormat(args, format),
            quiet,
            policy: parseFlag(commandArgs, "--policy"),
            local: parseFlag(commandArgs, "--local"),
            localOnly: parseFlag(commandArgs, "--local-only"),
            baseline: parseOptionValue(commandArgs, "--baseline"),
            outFile: parseOptionValue(commandArgs, "--out"),
            runId: parseOptionValue(commandArgs, "--run-id"),
            phase: parseOptionValue(commandArgs, "--phase"),
            ruleIds: commandArgs.flatMap((arg, index, allArgs) => arg == "--rule" && allArgs[index + 1] ? [String(allArgs[index + 1])] : []),
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
        });
    },
    plan: async ({ cwd, commandArgs, ci, format, quiet }) => {
        const { runPlan } = await import("./plan.js");
        return runPlan(cwd, {
            ci,
            format,
            quiet,
            outFile: parseOptionValue(commandArgs, "--out"),
            runId: parseOptionValue(commandArgs, "--run-id"),
        });
    },
    lanes: async ({ cwd, commandArgs, format, quiet }) => {
        const { runLanes } = await import("./lanes.js");
        const [action, laneId] = positionalArgs(commandArgs);
        if (action === "start" || action === "complete") {
            return runLanes(cwd, { format, quiet, action, laneId });
        }
        return runLanes(cwd, { format, quiet });
    },
    execute: async ({ cwd, commandArgs, format, quiet }) => {
        const { runExecution } = await import("./execute.js");
        return runExecution(cwd, {
            format,
            quiet,
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
            workerAdapter: parseOptionValue(commandArgs, "--worker-adapter"),
        });
    },
    cycle: async ({ cwd, commandArgs, format, quiet }) => {
        const { runCycle } = await import("./cycle.js");
        return runCycle(cwd, {
            format,
            quiet,
            stopOnError: !parseFlag(commandArgs, "--no-stop-on-error"),
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
        });
    },
    workers: async ({ cwd, commandArgs, format, quiet }) => {
        const { runWorkers } = await import("./workers.js");
        const action = firstPositionalArg(commandArgs, ["--from"]);
        if (action === "assign") {
            return runWorkers(cwd, { format, quiet, action: "assign" });
        }
        if (action === "submit") {
            return runWorkers(cwd, { format, quiet, action: "submit", from: parseOptionValue(commandArgs, "--from") });
        }
        if (action === "launch-plan") {
            return runWorkers(cwd, { format, quiet, action: "launch-plan" });
        }
        return runWorkers(cwd, { format, quiet });
    },
    orchestrate: async ({ cwd, commandArgs, format, quiet }) => {
        const { runOrchestrate } = await import("./orchestrate.js");
        const lanesValue = parseOptionValue(commandArgs, "--lanes");
        const lanes = lanesValue === undefined ? 3 : Number.parseInt(lanesValue, 10);
        if (!Number.isFinite(lanes) || Number.isNaN(lanes) || lanes < 1) {
            const message = "playbook orchestrate: --lanes must be a positive integer.";
            if (format === "json") {
                console.log(JSON.stringify({ schemaVersion: "1.0", command: "orchestrate", error: message }, null, 2));
            }
            else {
                console.error(message);
            }
            return ExitCode.Failure;
        }
        return runOrchestrate(cwd, {
            format,
            quiet,
            goal: parseOptionValue(commandArgs, "--goal"),
            tasksFile: parseOptionValue(commandArgs, "--tasks-file"),
            lanes,
            // --out-dir is the documented option; --out is its older spelling (a directory here, not a JSON file).
            outDir: parseOptionValue(commandArgs, "--out-dir") ??
                parseOptionValue(commandArgs, "--out") ??
                ".playbook/orchestrator",
            artifactFormat: parseOrchestrateArtifactFormat(commandArgs, format),
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
        });
    },
    apply: async ({ cwd, commandArgs, ci, format, quiet }) => {
        const { runApplyCommand } = await import("./apply.js");
        return runApplyCommand(cwd, {
            ci,
            format,
            quiet,
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
            policyCheck: parseFlag(commandArgs, "--policy-check"),
            policy: parseFlag(commandArgs, "--policy"),
            fromPlan: parseOptionValue(commandArgs, "--from-plan"),
            maintenanceApprovalsPath: parseOptionValue(commandArgs, "--maintenance-approvals"),
            tasks: parseOptionValues(commandArgs, "--task"),
            runId: parseOptionValue(commandArgs, "--run-id"),
            ...parseOverrideArgs(commandArgs),
        });
    },
    fix: async ({ cwd, commandArgs, ci, explain, format, quiet }) => {
        const { runFix } = await import("./fix.js");
        return runFix(cwd, {
            dryRun: parseFlag(commandArgs, "--dry-run"),
            yes: parseFlag(commandArgs, "--yes"),
            only: parseOptionValue(commandArgs, "--only"),
            ci,
            explain,
            format,
            quiet,
        });
    },
    doctor: async ({ cwd, commandArgs, format, quiet }) => {
        const { runDoctor } = await import("./doctor.js");
        return runDoctor(cwd, {
            ai: parseFlag(commandArgs, "--ai"),
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
            format,
            quiet,
        });
    },
    status: async ({ cwd, ci, format, quiet, commandArgs }) => {
        const { runStatus } = await import("./status.js");
        const scopeArg = firstPositionalArg(commandArgs);
        const proofGate = parseFlag(commandArgs, "--proof-gate");
        const scope = scopeArg === "fleet"
            ? "fleet"
            : scopeArg === "queue"
                ? "queue"
                : scopeArg === "execute"
                    ? "execute"
                    : scopeArg === "receipt"
                        ? "receipt"
                        : scopeArg === "updated"
                            ? "updated"
                            : scopeArg === "proof"
                                ? "proof"
                                : "repo";
        return runStatus(cwd, {
            ci,
            format,
            quiet,
            scope,
            proofPolicy: proofGate ? "enforce" : "report",
        });
    },
    upgrade: async ({ cwd, commandArgs, ci, explain, format, quiet }) => {
        const { runUpgrade } = await import("./upgrade.js");
        return runUpgrade(cwd, {
            check: parseFlag(commandArgs, "--check"),
            apply: parseFlag(commandArgs, "--apply"),
            dryRun: parseFlag(commandArgs, "--dry-run"),
            offline: parseFlag(commandArgs, "--offline"),
            from: parseOptionValue(commandArgs, "--from"),
            to: parseOptionValue(commandArgs, "--to"),
            ci,
            explain,
            format,
            quiet,
        });
    },
    changelog: async ({ cwd, commandArgs, format, quiet }) => {
        const { runChangelog } = await import("./changelog.js");
        return runChangelog(cwd, commandArgs, {
            format,
            quiet,
        });
    },
    release: async ({ cwd, commandArgs, format, quiet }) => {
        const { runRelease } = await import("./release.js");
        return runRelease(cwd, commandArgs, { format, quiet });
    },
    docs: async ({ cwd, commandArgs, ci, format, quiet }) => {
        const { runDocs } = await import("./docs.js");
        return runDocs(cwd, commandArgs, { ci, format, quiet });
    },
    audit: async ({ cwd, commandArgs, format, quiet }) => {
        const { runAuditArchitecture } = await import("./auditArchitecture.js");
        return runAuditArchitecture(cwd, commandArgs, { format, quiet });
    },
    diagram: async ({ cwd, commandArgs, format, quiet }) => {
        const { runDiagram } = await import("./diagram.js");
        const diagramTarget = firstPositionalArg(commandArgs, ["--repo"]);
        return runDiagram(cwd, {
            repo: parseOptionValue(commandArgs, "--repo") ?? ".",
            out: parseOptionValue(commandArgs, "--out") ??
                "docs/ARCHITECTURE_DIAGRAMS.md",
            deps: parseFlag(commandArgs, "--deps"),
            structure: parseFlag(commandArgs, "--structure"),
            format,
            quiet,
            target: diagramTarget,
        });
    },
    explain: async ({ cwd, commandArgs, format, quiet }) => {
        const { runExplain } = await import("./explain.js");
        return runExplain(cwd, commandArgs, {
            format,
            quiet,
            outFile: parseOptionValue(commandArgs, "--out"),
        });
    },
    context: async ({ cwd, format, quiet }) => {
        const { runContext } = await import("./context.js");
        return runContext(cwd, { format, quiet });
    },
    "ai-context": async ({ cwd, format, quiet }) => {
        const { runAiContext } = await import("./aiContext.js");
        return runAiContext(cwd, { format, quiet });
    },
    "ai-contract": async ({ cwd, format, quiet }) => {
        const { runAiContract } = await import("./aiContract.js");
        return runAiContract(cwd, { format, quiet });
    },
    ai: async ({ cwd, commandArgs, format, quiet }) => {
        const { runAi } = await import('./ai.js');
        return runAi(cwd, commandArgs, {
            format,
            quiet,
            outFile: parseOptionValue(commandArgs, '--out')
        });
    },
    contracts: async ({ cwd, commandArgs, format, quiet }) => {
        const { runContracts } = await import("./contracts.js");
        return runContracts(cwd, {
            format,
            quiet,
            out: parseOptionValue(commandArgs, "--out"),
        });
    },
    schema: async ({ cwd, commandArgs, format, quiet }) => {
        const { runSchema } = await import("./schema.js");
        return runSchema(cwd, commandArgs, { format, quiet });
    },
    memory: async ({ cwd, commandArgs, format, quiet }) => {
        const { runMemory } = await import("./memory.js");
        return runMemory(cwd, commandArgs, { format, quiet });
    },
    story: async ({ cwd, commandArgs, format, quiet }) => {
        const { runStory } = await import("./story.js");
        return runStory(cwd, commandArgs, { format, quiet });
    },
    promote: async ({ cwd, commandArgs, format, quiet }) => {
        const { runPromote } = await import("./promote.js");
        return runPromote(cwd, commandArgs, { format, quiet });
    },
    knowledge: async ({ cwd, commandArgs, format, quiet }) => {
        const { runKnowledge } = await import("./knowledge.js");
        return runKnowledge(cwd, commandArgs, { format, quiet });
    },
    security: async ({ cwd, commandArgs, format, quiet }) => {
        const { runSecurity } = await import("./security.js");
        return runSecurity(cwd, commandArgs, { format, quiet });
    },
    telemetry: async ({ cwd, commandArgs, format, quiet }) => {
        const { runTelemetry } = await import("./telemetry.js");
        return runTelemetry(cwd, commandArgs, {
            format,
            quiet,
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
        });
    },
    commit: async ({ cwd, commandArgs, format, quiet }) => {
        const { runCommit, withoutGitOptionValues } = await import("./commit.js");
        // `commit -m "--help"` is a message, not a help request.
        const flagArgs = withoutGitOptionValues(commandArgs);
        return runCommit(cwd, commandArgs, {
            format,
            quiet,
            help: parseFlag(flagArgs, "--help") || parseFlag(flagArgs, "-h"),
        });
    },
    policy: async ({ cwd, commandArgs, format, quiet }) => {
        const { runPolicy } = await import("./policy.js");
        return runPolicy(cwd, commandArgs, {
            format,
            quiet,
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
        });
    },
    improve: async ({ cwd, commandArgs, format, quiet }) => {
        const { runImprove, runImproveCommands, runImproveOpportunities, runImproveApplySafe, runImproveApprove, parseImproveApproveProposalId, } = await import("./improve.js");
        const help = parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h");
        const subcommand = firstPositionalArg(commandArgs);
        if (subcommand === "opportunities") {
            return runImproveOpportunities(cwd, { format, quiet, help });
        }
        if (subcommand === "commands") {
            return runImproveCommands(cwd, { format, quiet, help });
        }
        if (subcommand === "apply-safe") {
            return runImproveApplySafe(cwd, { format, quiet, help });
        }
        if (subcommand === "approve") {
            const proposalId = parseImproveApproveProposalId(commandArgs);
            return runImproveApprove(cwd, proposalId, { format, quiet, help });
        }
        return runImprove(cwd, { format, quiet, help });
    },
    agent: async ({ cwd, commandArgs, format, quiet }) => {
        const { runAgent } = await import("./agent.js");
        return runAgent(cwd, commandArgs, { format, quiet });
    },
    receipt: async ({ cwd, commandArgs, format, quiet }) => {
        const { runReceipt } = await import("./receipt.js");
        return runReceipt(cwd, commandArgs, { format, quiet });
    },
    observer: async ({ cwd, commandArgs, format, quiet }) => {
        const { runObserver } = await import("./observer.js");
        return runObserver(cwd, commandArgs, { format, quiet });
    },
    learn: async ({ cwd, commandArgs, format, quiet }) => {
        const { runLearnDraft } = await import("./learnDraft.js");
        const { runLearnDoctrine } = await import("./learnDoctrine.js");
        // `learn --base main draft` names `draft`, not the base ref.
        const learnValueOptions = ["--base", "--input", "--summary"];
        const subcommand = firstPositionalArg(commandArgs, learnValueOptions);
        if (subcommand !== "draft" && subcommand !== "doctrine") {
            const message = 'playbook learn: unsupported subcommand. Use "playbook learn draft" or "playbook learn doctrine".';
            if (format === "json") {
                console.log(JSON.stringify({ schemaVersion: "1.0", command: "learn", error: message }, null, 2));
            }
            else {
                console.error(message);
            }
            return ExitCode.Failure;
        }
        const subcommandArgs = withoutFirstPositional(commandArgs, learnValueOptions);
        if (subcommand === "doctrine") {
            // `learn doctrine` is report-only and writes no artifact; refuse `--out` rather than drop it.
            if (subcommandArgs.includes("--out")) {
                const message = unsupportedSubcommandOutMessage("learn", "doctrine");
                if (format === "json") {
                    console.log(JSON.stringify({ schemaVersion: "1.0", command: "learn", error: message }, null, 2));
                }
                else {
                    console.error(message);
                }
                return ExitCode.Failure;
            }
            return runLearnDoctrine(cwd, subcommandArgs, {
                format,
                quiet,
                inputPath: parseOptionValue(subcommandArgs, "--input"),
                summaryText: parseOptionValue(subcommandArgs, "--summary"),
            });
        }
        return runLearnDraft(cwd, subcommandArgs, {
            format,
            quiet,
            outFile: parseOptionValue(subcommandArgs, "--out"),
            baseRef: parseOptionValue(subcommandArgs, "--base"),
            diffContext: parseLearnDiffContext(subcommandArgs),
            appendNotes: parseFlag(subcommandArgs, "--append-notes"),
        });
    },
    rules: async ({ cwd, explain, format, quiet }) => {
        const { runRules } = await import("./rules.js");
        return runRules(cwd, { explain, format, quiet });
    },
    index: async ({ cwd, commandArgs, format, quiet }) => {
        const { runIndex } = await import("./repoIndex.js");
        return runIndex(cwd, {
            format,
            quiet,
            outFile: parseOptionValue(commandArgs, "--out"),
        });
    },
    graph: async ({ cwd, commandArgs, format, quiet }) => {
        const { runGraph } = await import("./graph.js");
        return runGraph(cwd, {
            format,
            quiet,
            args: commandArgs,
            outFile: parseOptionValue(commandArgs, "--out"),
        });
    },
    ask: async ({ cwd, commandArgs, format, quiet }) => {
        const { runAsk } = await import("./ask.js");
        return runAsk(cwd, commandArgs, {
            format,
            quiet,
            outFile: parseOptionValue(commandArgs, "--out"),
            mode: parseOptionValue(commandArgs, "--mode"),
            repoContext: parseFlag(commandArgs, "--repo-context"),
            module: parseOptionValue(commandArgs, "--module"),
            diffContext: parseFlag(commandArgs, "--diff-context"),
            base: parseOptionValue(commandArgs, "--base"),
            withMemory: parseFlag(commandArgs, "--with-memory"),
            withRepoContextMemory: parseFlag(commandArgs, "--with-repo-context-memory"),
            withDiffContextMemory: parseFlag(commandArgs, "--with-diff-context-memory"),
        });
    },
    deps: async ({ cwd, commandArgs, format, quiet }) => {
        const { runDeps } = await import("./deps.js");
        return runDeps(cwd, commandArgs, {
            format,
            quiet,
            outFile: parseOptionValue(commandArgs, "--out"),
        });
    },
    route: async ({ cwd, commandArgs, format, quiet }) => {
        const { runRoute } = await import("./route.js");
        return runRoute(cwd, commandArgs, {
            format,
            quiet,
            codexPrompt: parseFlag(commandArgs, "--codex-prompt"),
            help: parseFlag(commandArgs, "--help") || parseFlag(commandArgs, "-h"),
        });
    },
    query: async ({ cwd, commandArgs, format, quiet }) => {
        const { runQuery } = await import("./query.js");
        return runQuery(cwd, commandArgs, {
            format,
            quiet,
            outFile: parseOptionValue(commandArgs, "--out"),
        });
    },
    architecture: async ({ cwd, commandArgs, format, quiet }) => {
        const { runArchitecture } = await import("./architecture.js");
        return runArchitecture(cwd, commandArgs, { format, quiet });
    },
    session: async ({ cwd, commandArgs, format, quiet }) => {
        const { runSession } = await import("./session.js");
        return runSession(cwd, commandArgs, { format, quiet });
    },
    patterns: async ({ cwd, commandArgs, format, quiet }) => {
        const { runPatterns } = await import("./patterns.js");
        return runPatterns(cwd, commandArgs, {
            format,
            quiet,
            outFile: parseOptionValue(commandArgs, "--out"),
        });
    },
};
const commandOrder = [
    "demo",
    "init",
    "analyze",
    "pilot",
    "analyze-pr",
    "review-pr",
    "ignore",
    "test-triage",
    "test-fix-plan",
    "test-autofix",
    "remediation-status",
    "failure",
    "rendezvous",
    "interop",
    "verify",
    "plan",
    "orchestrate",
    "lanes",
    "workers",
    "execute",
    "cycle",
    "apply",
    "commit",
    "fix",
    "doctor",
    "status",
    "upgrade",
    "diagram",
    "explain",
    "context",
    "ai-context",
    "ai-contract",
    "ai",
    "contracts",
    "changelog",
    "release",
    "docs",
    "audit",
    "schema",
    "rules",
    "index",
    "graph",
    "ask",
    "deps",
    "query",
    "route",
    "architecture",
    "session",
    "patterns",
    "story",
    "promote",
    "learn",
    "memory",
    "improve",
    "knowledge",
    "security",
    "telemetry",
    "policy",
    "agent",
    "observer",
    "receipt",
];
const metadataByName = new Map(commandMetadata.map((command) => [command.name, command]));
export const commandRegistry = commandOrder.map((name) => {
    const metadata = metadataByName.get(name);
    const run = commandRunners[name];
    if (!metadata || !run) {
        throw new Error(`Command registry is out of sync for "${name}"`);
    }
    return {
        name: metadata.name,
        description: metadata.description,
        run,
    };
});
const commandMap = new Map(commandRegistry.map((command) => [command.name, command]));
export const listRegisteredCommands = () => [
    ...commandRegistry,
];
export const hasRegisteredCommand = (commandName) => commandMap.has(commandName);
export const runRegisteredCommand = async (commandName, context) => {
    const command = commandMap.get(commandName);
    if (!command) {
        return { exitCode: ExitCode.Failure, childCommands: [] };
    }
    const result = await command.run(context);
    if (typeof result === "number") {
        return { exitCode: result, childCommands: [] };
    }
    return {
        exitCode: result.exitCode,
        childCommands: result.childCommands ?? [],
    };
};
//# sourceMappingURL=index.js.map