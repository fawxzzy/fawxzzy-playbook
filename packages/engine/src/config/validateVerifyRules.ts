import type { PlaybookConfig } from './schema.js';

export type VerifyRuleConfigIssue = {
  /** Rule the issue disables, or null for `verify.policy.rules`. */
  ruleId: string | null;
  key: string;
  message: string;
};

type RuleListKey = keyof PlaybookConfig['verify']['rules'];

type FieldSpec = { name: string; kind: 'string[]' | 'string'; required: boolean };

const RULE_ENTRY_FIELDS: Record<RuleListKey, FieldSpec[]> = {
  requireNotesOnChanges: [
    { name: 'whenChanged', kind: 'string[]', required: true },
    { name: 'mustTouch', kind: 'string[]', required: true }
  ],
  migrationsAppendOnly: [{ name: 'globs', kind: 'string[]', required: true }],
  generatedFilesInSync: [
    { name: 'inputs', kind: 'string[]', required: true },
    { name: 'outputs', kind: 'string[]', required: true },
    { name: 'regenerate', kind: 'string', required: false }
  ],
  requireTestRegistration: [
    { name: 'tests', kind: 'string[]', required: true },
    { name: 'registries', kind: 'string[]', required: true },
    { name: 'covered', kind: 'string[]', required: false }
  ]
};

const describeType = (value: unknown): string => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
};

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

const ruleIssue = (ruleId: string, key: string, expected: string, value: unknown): VerifyRuleConfigIssue => ({
  ruleId,
  key,
  message: `playbook.config.json: ${key} must be ${expected} (got ${describeType(value)}); rule ${ruleId} cannot run until this is fixed.`
});

/**
 * playbook.config.json is not schema-validated at load time, and a wrong-type rule value used to switch the
 * rule off silently (or crash it). This reports every wrong-type or missing required value by its key and
 * returns a runnable config with the invalid lists/entries removed, so the caller can fail loudly.
 */
export const validateVerifyRulesConfig = (config: PlaybookConfig): { config: PlaybookConfig; issues: VerifyRuleConfigIssue[] } => {
  const issues: VerifyRuleConfigIssue[] = [];
  const rules: Record<string, unknown> = { ...config.verify.rules };

  for (const ruleId of Object.keys(RULE_ENTRY_FIELDS) as RuleListKey[]) {
    const listKey = `verify.rules.${ruleId}`;
    const value: unknown = config.verify.rules[ruleId];
    if (value === undefined) continue;
    if (!Array.isArray(value)) {
      issues.push(ruleIssue(ruleId, listKey, 'an array', value));
      rules[ruleId] = [];
      continue;
    }

    const validEntries = value.filter((entry: unknown, index: number) => {
      const entryKey = `${listKey}[${index}]`;
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        issues.push(ruleIssue(ruleId, entryKey, 'an object', entry));
        return false;
      }
      let entryValid = true;
      for (const field of RULE_ENTRY_FIELDS[ruleId]) {
        const fieldValue = (entry as Record<string, unknown>)[field.name];
        if (fieldValue === undefined && !field.required) continue;
        const fieldValid = field.kind === 'string[]' ? isStringArray(fieldValue) : typeof fieldValue === 'string';
        if (!fieldValid) {
          issues.push(ruleIssue(ruleId, `${entryKey}.${field.name}`, field.kind === 'string[]' ? 'an array of strings' : 'a string', fieldValue));
          entryValid = false;
        }
      }
      return entryValid;
    });
    if (validEntries.length !== value.length) rules[ruleId] = validEntries;
  }

  let policyRules: unknown = config.verify.policy?.rules;
  if (policyRules !== undefined && !isStringArray(policyRules)) {
    issues.push({
      ruleId: null,
      key: 'verify.policy.rules',
      message: `playbook.config.json: verify.policy.rules must be an array of strings (got ${describeType(policyRules)}); policy mode cannot run until this is fixed.`
    });
    policyRules = [];
  }

  if (issues.length === 0) return { config, issues };

  return {
    config: {
      ...config,
      verify: {
        ...config.verify,
        policy: { ...config.verify.policy, rules: policyRules as string[] },
        rules: rules as PlaybookConfig['verify']['rules']
      }
    },
    issues
  };
};
