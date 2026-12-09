import fs from 'node:fs';
import path from 'node:path';
import { defaultConfig, type PlaybookConfig } from './schema.js';
import type { VerifyRuleConfigIssue } from './validateVerifyRules.js';

type PlainObject = Record<string, unknown>;

const isPlainObject = (value: unknown): value is PlainObject => value !== null && typeof value === 'object' && !Array.isArray(value);

const describeType = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

/**
 * Object-valued verify sections are merged over the defaults. A non-object value (a string, an array, a
 * boolean) used to be spread in and silently ignored; it is now dropped and reported by its key.
 */
const objectSection = (value: unknown, key: string, issues: VerifyRuleConfigIssue[], user = 'verify'): PlainObject | undefined => {
  if (value === undefined || isPlainObject(value)) return value;
  issues.push({
    ruleId: null,
    key,
    message: `playbook.config.json: ${key} must be an object (got ${describeType(value)}); ${user} uses the defaults for ${key} until this is fixed.`
  });
  return undefined;
};

export const loadConfig = (repoRoot: string): { config: PlaybookConfig; warning?: string; issues?: VerifyRuleConfigIssue[] } => {
  const filePath = path.join(repoRoot, 'playbook.config.json');
  if (!fs.existsSync(filePath)) {
    return { config: defaultConfig, warning: 'playbook.config.json not found; using defaults (this is not an error). Add playbook.config.json for explicit settings and .playbookignore to tune scan scope.' };
  }

  const raw: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const issues: VerifyRuleConfigIssue[] = [];
  if (!isPlainObject(raw)) {
    // A top-level string was spread in character by character; an array or number passed verify unnoticed.
    issues.push({
      ruleId: null,
      key: '(top level)',
      message: `playbook.config.json: the config must be an object (got ${describeType(raw)}); Playbook uses the defaults until this is fixed.`
    });
  }
  const parsed = (isPlainObject(raw) ? raw : {}) as Partial<PlaybookConfig>;
  const verify = objectSection(parsed.verify, 'verify', issues);
  const verifyPolicy = objectSection(verify?.policy, 'verify.policy', issues);
  const verifyLocal = objectSection(verify?.local, 'verify.local', issues);
  const verifyRules = objectSection(verify?.rules, 'verify.rules', issues);
  const docs = objectSection(parsed.docs, 'docs', issues, 'Playbook');
  const analyze = objectSection(parsed.analyze, 'analyze', issues, 'Playbook');
  const memory = objectSection(parsed.memory, 'memory', issues, 'Playbook');
  const pressurePolicy = objectSection(memory?.pressurePolicy, 'memory.pressurePolicy', issues, 'Playbook');
  const watermarks = objectSection(pressurePolicy?.watermarks, 'memory.pressurePolicy.watermarks', issues, 'Playbook');
  const config: PlaybookConfig = {
    ...defaultConfig,
    ...parsed,
    docs: { ...defaultConfig.docs, ...docs },
    analyze: { ...defaultConfig.analyze, ...analyze },
    verify: {
      ...defaultConfig.verify,
      ...verify,
      policy: verifyPolicy ? (verifyPolicy as PlaybookConfig['verify']['policy']) : defaultConfig.verify.policy,
      local: {
        ...defaultConfig.verify.local,
        ...verifyLocal
      },
      rules: {
        ...defaultConfig.verify.rules,
        ...verifyRules
      }
    },
    memory: {
      ...defaultConfig.memory,
      ...memory,
      pressurePolicy: {
        ...defaultConfig.memory.pressurePolicy,
        ...pressurePolicy,
        watermarks: {
          ...defaultConfig.memory.pressurePolicy.watermarks,
          ...watermarks
        }
      }
    }
  };

  return issues.length > 0 ? { config, issues } : { config };
};
