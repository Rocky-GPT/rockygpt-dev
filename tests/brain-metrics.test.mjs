import assert from 'node:assert/strict';
import test from 'node:test';
import { brainMetrics, brainTrace } from '../lib/brain-metrics.ts';

test("the Brain's trace is read from a good turn, a failed turn, and absent when none was sent", () => {
  const lookup = { tool: 'office_facts', status: 'ok' };
  assert.deepEqual(brainTrace({ answer: 'x', trace: [lookup] }), [lookup]);
  assert.deepEqual(brainTrace({ answer: 'x', trace: [] }), []);
  assert.deepEqual(brainTrace({ reason: 'x', upstreamResponse: { trace: [lookup] } }), [lookup]);
  assert.equal(brainTrace({ reason: 'x', upstreamResponse: { metrics: {} } }), undefined);
  assert.equal(brainTrace({ answer: 'x' }), undefined);
  assert.equal(brainTrace(undefined), undefined);
});

test('metrics are read from a good turn and from a failed turn, and absent when none were sent', () => {
  const metrics = { decidedBy: 'model', modelCalls: 2 };
  assert.deepEqual(brainMetrics({ answer: 'x', metrics }), metrics);
  assert.deepEqual(brainMetrics({ reason: 'x', upstreamResponse: { metrics } }), metrics);
  assert.equal(brainMetrics({ answer: 'x' }), undefined);
  assert.equal(brainMetrics(undefined), undefined);
});

test('v4 Brain trace objects normalize into lookup cards and metrics', () => {
  const payload = {
    answer: 'Registrar Office — D-224',
    model: 'gpt-6-luna',
    release_version: '20261213T163524Z-refresh',
    trace: {
      path: 'agent',
      tools: [{ tool: 'lookup_entity', args: '{"query":"Registrar"}' }],
      calls_made: 2,
      spent_nusd: 1_500_000,
    },
  };
  assert.deepEqual(brainTrace(payload), [
    { tool: 'lookup_entity', arguments: { query: 'Registrar' }, status: 'ok' },
  ]);
  assert.deepEqual(brainMetrics(payload), {
    decidedBy: 'agent',
    modelCalls: 2,
    spentUsd: 0.0015,
    model: 'gpt-6-luna',
    releaseVersion: '20261213T163524Z-refresh',
  });
});
