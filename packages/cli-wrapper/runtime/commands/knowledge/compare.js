import { knowledgeCompareQuery } from '@zachariahredfield/playbook-engine';
import { parseIntegerOption, readOptionValue } from './shared.js';
import { positionalArgs } from '../../lib/positionalArgs.js';
export const runKnowledgeCompare = (cwd, args) => {
    const positional = positionalArgs(args, ['--days']);
    const leftId = positional[1];
    const rightId = positional[2];
    if (!leftId || !rightId) {
        throw new Error('playbook knowledge compare: missing required <left-id> and <right-id> arguments');
    }
    return knowledgeCompareQuery(cwd, leftId, rightId, {
        staleDays: parseIntegerOption(readOptionValue(args, '--days'), '--days')
    });
};
//# sourceMappingURL=compare.js.map