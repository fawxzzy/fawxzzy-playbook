import {
  buildModuleDigestsArtifact,
  buildModuleContextDigests,
  generateCompactionCandidateArtifact,
  generateRepositoryGraph,
  generateRepositoryIndex,
  MODULE_DIGESTS_RELATIVE_PATH,
  MODULE_CONTEXT_DIR_RELATIVE_PATH,
  REPOSITORY_GRAPH_RELATIVE_PATH,
  SYSTEM_MAP_RELATIVE_PATH,
  writeModuleDigestsArtifact,
  writeModuleContextDigests,
  writeSystemMapArtifact
} from '@zachariahredfield/playbook-engine';
import fs from 'node:fs';
import path from 'node:path';
import { ExitCode } from '../lib/cliContract.js';
import { emitJsonOutput, writeJsonArtifactAbsolute, writeRequestedJsonArtifact } from '../lib/jsonArtifact.js';

type IndexOptions = {
  format: 'text' | 'json';
  quiet: boolean;
  outFile?: string;
};

type IndexResult = {
  command: 'index';
  ok: true;
  indexFile: '.playbook/repo-index.json';
  graphFile: '.playbook/repo-graph.json';
  moduleDigestFile: '.playbook/module-digests.json';
  systemMapFile: '.playbook/system-map.json';
  contextDir: '.playbook/context/modules';
  framework: string;
  architecture: string;
  modules: string[];
};

const INDEX_RELATIVE_PATH = '.playbook/repo-index.json' as const;
const ARCHITECTURE_REGISTRY_RELATIVE_PATH = '.playbook/architecture/subsystems.json' as const;

const readPreviousArtifact = (absolutePath: string): Buffer | null => (fs.existsSync(absolutePath) ? fs.readFileSync(absolutePath) : null);

const restorePreviousArtifact = (absolutePath: string, previous: Buffer | null): void => {
  if (previous === null) {
    fs.rmSync(absolutePath, { force: true });
    return;
  }
  fs.writeFileSync(absolutePath, previous);
};

const writeRepositoryIndex = (cwd: string): { indexPath: string; result: IndexResult; systemMapWritten: boolean } => {
  const index = generateRepositoryIndex(cwd);
  const graph = generateRepositoryGraph(index);
  const indexPath = path.join(cwd, INDEX_RELATIVE_PATH);
  const graphPath = path.join(cwd, REPOSITORY_GRAPH_RELATIVE_PATH);
  const previousIndex = readPreviousArtifact(indexPath);
  const previousGraph = readPreviousArtifact(graphPath);

  writeJsonArtifactAbsolute(indexPath, index as Record<string, unknown>, 'index', { envelope: false });
  writeJsonArtifactAbsolute(graphPath, graph as Record<string, unknown>, 'index', { envelope: false });
  // Digest builders read the index from disk, so build every digest before writing any; on failure put the
  // previous index and graph back so the artifacts on disk never mix new and stale generations.
  let moduleDigests: ReturnType<typeof buildModuleContextDigests>;
  let compactModuleDigests: ReturnType<typeof buildModuleDigestsArtifact>;
  try {
    moduleDigests = buildModuleContextDigests(cwd, index, graph);
    compactModuleDigests = buildModuleDigestsArtifact(cwd, index, graph);
  } catch (error) {
    restorePreviousArtifact(indexPath, previousIndex);
    restorePreviousArtifact(graphPath, previousGraph);
    throw error;
  }
  writeModuleContextDigests(cwd, moduleDigests);
  writeModuleDigestsArtifact(cwd, compactModuleDigests);
  generateCompactionCandidateArtifact({ repoRoot: cwd, index, graph });

  const architectureRegistryPath = path.join(cwd, ARCHITECTURE_REGISTRY_RELATIVE_PATH);
  const systemMapWritten = fs.existsSync(architectureRegistryPath);
  if (systemMapWritten) {
    writeSystemMapArtifact(cwd);
  }

  return {
    indexPath,
    systemMapWritten,
    result: {
      command: 'index',
      ok: true,
      indexFile: INDEX_RELATIVE_PATH,
      graphFile: REPOSITORY_GRAPH_RELATIVE_PATH,
      moduleDigestFile: MODULE_DIGESTS_RELATIVE_PATH,
      systemMapFile: SYSTEM_MAP_RELATIVE_PATH,
      contextDir: MODULE_CONTEXT_DIR_RELATIVE_PATH,
      framework: index.framework,
      architecture: index.architecture,
      modules: index.modules.map((moduleEntry: { name: string }) => moduleEntry.name)
    }
  };
};

export const runIndex = async (cwd: string, options: IndexOptions): Promise<number> => {
  const { result, systemMapWritten } = writeRepositoryIndex(cwd);

  if (options.format === 'json') {
    emitJsonOutput({ cwd, command: 'index', payload: result, outFile: options.outFile });
    return ExitCode.Success;
  }

  writeRequestedJsonArtifact({ cwd, command: 'index', payload: result, outFile: options.outFile });

  if (!options.quiet) {
    console.log('Repository Intelligence');
    console.log('───────────────────────');
    console.log(`Index file: ${result.indexFile}`);
    console.log(`Graph file: ${result.graphFile}`);
    console.log(`Module digests: ${result.moduleDigestFile}`);
    console.log(
      `System map file: ${systemMapWritten ? result.systemMapFile : `not written (needs ${ARCHITECTURE_REGISTRY_RELATIVE_PATH})`}`
    );
    console.log(`Context digests: ${result.contextDir}`);
    console.log(`Framework: ${result.framework}`);
    console.log(`Architecture: ${result.architecture}`);
    console.log(`Modules: ${result.modules.length > 0 ? result.modules.join(', ') : 'none'}`);
  }

  return ExitCode.Success;
};
