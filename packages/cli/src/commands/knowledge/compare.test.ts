import { beforeEach, describe, expect, it, vi } from 'vitest';

const { knowledgeCompareQuery } = vi.hoisted(() => ({ knowledgeCompareQuery: vi.fn() }));

vi.mock('@zachariahredfield/playbook-engine', () => ({ knowledgeCompareQuery }));

import { runKnowledgeCompare } from './compare.js';

describe('runKnowledgeCompare', () => {
  beforeEach(() => {
    knowledgeCompareQuery.mockReset();
    knowledgeCompareQuery.mockReturnValue({ ok: true });
  });

  it('reads the two ids after option values (`compare --days 30 a b`)', () => {
    runKnowledgeCompare('/repo', ['compare', '--days', '30', 'left-id', 'right-id']);

    expect(knowledgeCompareQuery).toHaveBeenCalledWith('/repo', 'left-id', 'right-id', { staleDays: 30 });
  });

  it('skips global option values given before the ids (`compare --format json a b`)', () => {
    runKnowledgeCompare('/repo', ['compare', '--format', 'json', 'left-id', 'right-id']);

    expect(knowledgeCompareQuery).toHaveBeenCalledWith('/repo', 'left-id', 'right-id', { staleDays: undefined });
  });

  it('fails when an id is missing', () => {
    expect(() => runKnowledgeCompare('/repo', ['compare', 'left-id'])).toThrow('missing required <left-id> and <right-id>');
  });
});
