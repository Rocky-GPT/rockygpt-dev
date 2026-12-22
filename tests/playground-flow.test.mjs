import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlaygroundFlow } from '../lib/playground-flow.ts';

test('multi-round branching turn builds shelves, retry loop, and step 0 -> final step', () => {
  const flow = buildPlaygroundFlow({
    question: 'How does medical leave affect my scholarship?',
    latencyMs: 3250,
    raw: {
      status: 'answered',
      model: 'gpt-6-luna',
      release_version: '20261211T215548Z-gemini',
      answer: 'Medical leave requires documentation and may pause aid eligibility.',
      citations: [
        { id: 'c1', title: 'Medical Withdrawal', url: 'https://www.ramapo.edu/registrar/withdrawal/' },
        { id: 'c2', title: 'Financial Aid', url: 'https://www.ramapo.edu/finaid/' },
      ],
      trace: {
        path: 'agent',
        calls_made: 3,
        spent_nusd: 2_500_000,
        coverage: { needs: 2, available: [1, 2], selected: [1, 2], missing: [], evidence_chars: 4200 },
        tools: [
          {
            tool: 'lookup_entity',
            args: JSON.stringify({ query: 'Financial Aid', connection: 'scholarship', need: 2, needs: 2 }),
            refs: ['e1'],
            need: 2,
            round: 1,
            status: 'ok',
            truncated: false,
            chars: 900,
          },
          {
            tool: 'search_campus',
            args: JSON.stringify({ query: 'medical withdrawal leave policy', need: 1, needs: 2 }),
            refs: ['e2', 'e3'],
            need: 1,
            round: 1,
            status: 'ok',
            truncated: false,
            chars: 2100,
          },
          {
            tool: 'read_page',
            args: JSON.stringify({ url: 'https://www.ramapo.edu/registrar/withdrawal/' }),
            refs: ['e4'],
            need: 1,
            round: 2,
            status: 'ok',
            truncated: false,
            chars: 1200,
          },
        ],
      },
    },
  });

  assert.equal(flow.steps[0].kind, 'question');
  assert.equal(flow.steps[0].stepNumber, 0);
  assert.equal(flow.steps.at(-1)?.kind, 'answer');
  assert.equal(flow.roundsCount, 2);
  assert.equal(flow.retryLoopActive, true);
  assert.equal(flow.safetyFastLane, false);
  assert.equal(flow.firstIssueStep, undefined);
  assert.equal(flow.citations.length, 2);
  assert.equal(flow.spentUsd, 0.0025);

  const activeShelves = flow.shelves.filter((s) => s.active).map((s) => s.id);
  assert.deepEqual(activeShelves, ['entities', 'graph', 'documents', 'rules']);

  const evalRound1 = flow.steps.find((s) => s.id === 'evaluate-r1');
  assert.ok(evalRound1?.subtitle.includes('Looping back'));
});

test('grounding rejection and tool error highlight firstIssueStep and bugHint', () => {
  const flow = buildPlaygroundFlow({
    question: 'When is dining open Saturday?',
    latencyMs: 1900,
    raw: {
      status: 'unavailable',
      model: 'gpt-6-luna',
      release_version: '20261211T215548Z-gemini',
      answer: 'I could not verify that in campus records.',
      citations: [],
      trace: {
        path: 'agent',
        reason: 'grounding_rejected',
        selection_preview: '{"outcome":"success","items":[{"ref":"e1"}]}',
        coverage: { needs: 1, available: [1], selected: [], missing: [1], evidence_chars: 800 },
        tools: [
          {
            tool: 'query_schedule',
            args: JSON.stringify({ domain: 'dining_hours', offset: 1 }),
            refs: [],
            need: 1,
            round: 1,
            status: 'error',
            error: 'offset is only supported for menus',
            truncated: false,
            chars: 48,
          },
        ],
      },
    },
  });

  assert.equal(flow.firstIssueStep, 2);
  assert.equal(flow.steps[2].state, 'failed');
  assert.match(flow.steps[2].bugHint ?? '', /offset is only supported/);

  const completeStep = flow.steps.find((s) => s.kind === 'complete');
  assert.equal(completeStep?.state, 'failed');
  assert.match(completeStep?.bugHint ?? '', /grounding|success/i);
  assert.equal(flow.shelves.find((s) => s.id === 'schedules')?.active, true);
});

test('standalone safety fast lane skips retrieval cleanly', () => {
  const flow = buildPlaygroundFlow({
    question: 'I need emergency help 911',
    latencyMs: 12,
    raw: {
      status: 'partial',
      model: 'code-safety',
      release_version: '20261211T215548Z-gemini',
      answer: 'Call 911 or 988.',
      citations: [{ id: 'c1', title: 'Ramapo Public Safety', url: 'https://www.ramapo.edu/publicsafety/' }],
      trace: { path: 'safety', situation: 'crisis', llm_calls: 0 },
    },
  });

  assert.equal(flow.safetyFastLane, true);
  assert.equal(flow.steps[0].state, 'done');
  assert.equal(flow.steps.find((s) => s.kind === 'retrieval')?.state, 'skipped');
  assert.equal(flow.steps.at(-1)?.kind, 'answer');
});

test('retrieved previews tag used vs ignored refs, preserve duration_ms, and count round usage', () => {
  const flow = buildPlaygroundFlow({
    question: 'Where is the Registrar office and what is their phone number?',
    latencyMs: 950,
    raw: {
      status: 'answered',
      model: 'gpt-6-luna',
      release_version: '20261213T163524Z-refresh',
      answer: 'The Registrar is in D-224.',
      citations: [{ id: 'c1', title: 'Office of the Registrar', url: 'https://www.ramapo.edu/registrar/' }],
      trace: {
        path: 'agent',
        selected_refs: ['e1'],
        selection: '{"outcome":"answered","items":[{"ref":"e1","field":"location"}]}',
        publish: {
          verdict: 'published',
          outcome: 'answered',
          selected_refs: ['e1'],
          summary_status: 'kept',
          warnings: [],
        },
        tools: [
          {
            tool: 'lookup_entity',
            args: JSON.stringify({ query: 'Registrar' }),
            refs: ['e1', 'e2'],
            round: 1,
            status: 'ok',
            truncated: false,
            chars: 640,
            duration_ms: 14,
            previews: [
              {
                ref: 'e1',
                kind: 'office',
                title: 'Office of the Registrar',
                url: 'https://www.ramapo.edu/registrar/',
                snippet: 'Room D-224 · (201) 684-7695',
              },
              {
                ref: 'e2',
                kind: 'page',
                title: 'Registrar FAQ',
                url: 'https://www.ramapo.edu/registrar/faq/',
                snippet: 'Frequently asked registration questions.',
                warning: 'Archived fall snapshot',
              },
            ],
          },
        ],
      },
    },
  });

  const retrieval = flow.steps.find((s) => s.kind === 'retrieval');
  assert.ok(retrieval);
  const branch = retrieval.branches?.[0];
  assert.ok(branch);
  assert.equal(branch.durationMs, 14);
  assert.equal(branch.previews.length, 2);
  assert.equal(branch.previews[0].ref, 'e1');
  assert.equal(branch.previews[0].used, true);
  assert.equal(branch.previews[0].warning, undefined);
  assert.equal(branch.previews[1].ref, 'e2');
  assert.equal(branch.previews[1].used, false);
  assert.equal(branch.previews[1].warning, 'Archived fall snapshot');

  const evaluate = flow.steps.find((s) => s.kind === 'evaluate');
  assert.equal(
    evaluate?.logs.find((l) => l.label === 'Used vs. ignored')?.value,
    '1 used · 1 ignored'
  );

  const complete = flow.steps.find((s) => s.kind === 'complete');
  assert.equal(complete?.state, 'done');
  assert.equal(complete?.publishDiag?.verdict, 'published');
  assert.equal(complete?.publishDiag?.summaryStatus, 'kept');
  assert.deepEqual(complete?.publishDiag?.selectedRefs, ['e1']);
  assert.equal(complete?.publishDiag?.retrievedCount, 2);
  assert.equal(flow.firstIssueStep, undefined);
});

test('silent summary_dropped escalates Complete & Applicable? to warning and sets firstIssueStep', () => {
  const flow = buildPlaygroundFlow({
    question: 'Where is financial aid located?',
    latencyMs: 1120,
    raw: {
      status: 'answered',
      model: 'gpt-6-luna',
      release_version: '20261213T163524Z-refresh',
      answer: 'Financial Aid is listed in the campus directory.',
      citations: [{ id: 'c1', title: 'Financial Aid', url: 'https://www.ramapo.edu/finaid/' }],
      trace: {
        path: 'agent',
        selected_refs: ['e1'],
        selection: '{"outcome":"answered","summary":"Visit room B-204 for walk-in help.","items":[{"ref":"e1"}]}',
        publish: {
          verdict: 'published',
          outcome: 'answered',
          selected_refs: ['e1'],
          summary_status: 'dropped',
          summary_drop_reason: 'summary_unverified_room:B-204',
          summary_text: 'Visit room B-204 for walk-in help.',
          warnings: [],
        },
        tools: [
          {
            tool: 'lookup_entity',
            args: JSON.stringify({ query: 'Financial Aid' }),
            refs: ['e1'],
            round: 1,
            status: 'ok',
            truncated: false,
            chars: 320,
            duration_ms: 9,
          },
        ],
      },
    },
  });

  const complete = flow.steps.find((s) => s.kind === 'complete');
  assert.ok(complete);
  assert.equal(complete.state, 'warning');
  assert.equal(flow.firstIssueStep, complete.stepNumber);
  assert.match(complete.bugHint ?? '', /silently dropped/i);
  assert.match(complete.bugHint ?? '', /summary_unverified_room:B-204/);
  assert.match(complete.bugHint ?? '', /Visit room B-204 for walk-in help\./);
  assert.equal(complete.publishDiag?.summaryStatus, 'dropped');
  assert.equal(complete.publishDiag?.summaryDropReason, 'summary_unverified_room:B-204');
  assert.equal(complete.publishDiag?.summaryText, 'Visit room B-204 for walk-in help.');
});

test('publish.rejected_reason displays plain English + exact raw code in bugHint and System Log', () => {
  const flow = buildPlaygroundFlow({
    question: 'What are the honors requirements?',
    latencyMs: 1400,
    raw: {
      status: 'unavailable',
      model: 'gpt-6-luna',
      release_version: '20261213T163524Z-refresh',
      answer: 'I could not verify that.',
      citations: [],
      trace: {
        path: 'agent',
        reason: 'grounding_rejected',
        selection: '{"outcome":"answered","items":[{"ref":"e1","anchor":"3.85 GPA minimum"}]}',
        selection_preview: '{"outcome":"answered","items":[{"ref":"e1","anchor":"3.85 GPA minimum"}]}',
        selected_refs: ['e1'],
        publish: {
          verdict: 'rejected',
          outcome: 'unavailable',
          selected_refs: ['e1'],
          rejected_reason: 'resolve_failed:anchor_not_found:e1:3.85 GPA minimum',
          summary_status: 'none',
          warnings: [],
        },
        tools: [
          {
            tool: 'search_campus',
            args: JSON.stringify({ query: 'honors program requirements' }),
            refs: ['e1'],
            round: 1,
            status: 'ok',
            truncated: false,
            chars: 900,
            duration_ms: 21,
          },
        ],
      },
    },
  });

  const complete = flow.steps.find((s) => s.kind === 'complete');
  assert.ok(complete);
  assert.equal(complete.state, 'failed');
  assert.equal(flow.firstIssueStep, complete.stepNumber);
  assert.match(
    complete.bugHint ?? '',
    /resolve_failed:anchor_not_found:e1:3\.85 GPA minimum/
  );
  assert.match(complete.bugHint ?? '', /not found verbatim/i);
  const rejectLog = complete.logs.find((l) => l.label === 'Reject reason');
  assert.ok(rejectLog);
  assert.match(rejectLog.value, /resolve_failed:anchor_not_found:e1:3\.85 GPA minimum/);
  assert.equal(complete.publishDiag?.verdict, 'rejected');
  assert.equal(
    complete.publishDiag?.rejectedReason,
    'resolve_failed:anchor_not_found:e1:3.85 GPA minimum'
  );
  assert.equal(
    complete.publishDiag?.rawSelection,
    '{"outcome":"answered","items":[{"ref":"e1","anchor":"3.85 GPA minimum"}]}'
  );
});

test('trace.timings populates per-step LLM/tools timings across rounds and total Brain time', () => {
  const flow = buildPlaygroundFlow({
    question: 'Compare spring drop deadline and summer registration.',
    latencyMs: 1850,
    raw: {
      status: 'answered',
      model: 'gpt-6-luna',
      release_version: '20261213T163524Z-refresh',
      answer: 'Spring drop deadline is March 20; summer opens April 1.',
      citations: [{ id: 'c1', title: 'Academic Calendar', url: 'https://www.ramapo.edu/calendar/' }],
      trace: {
        path: 'agent',
        selected_refs: ['e1', 'e2'],
        timings: {
          total_ms: 1420,
          steps: [
            { step: 1, stage: 'searching', llm_ms: 620, tools_ms: 18, tool_count: 1 },
            { step: 2, stage: 'searching', llm_ms: 410, tools_ms: 22, tool_count: 1 },
            { step: 3, stage: 'writing', llm_ms: 350, tools_ms: 0, tool_count: 0 },
          ],
        },
        tools: [
          {
            tool: 'query_schedule',
            args: JSON.stringify({ domain: 'academic_dates', query: 'spring drop' }),
            refs: ['e1'],
            round: 1,
            status: 'ok',
            truncated: false,
            chars: 400,
            duration_ms: 18,
          },
          {
            tool: 'query_schedule',
            args: JSON.stringify({ domain: 'academic_dates', query: 'summer registration' }),
            refs: ['e2'],
            round: 2,
            status: 'ok',
            truncated: false,
            chars: 420,
            duration_ms: 22,
          },
        ],
      },
    },
  });

  assert.equal(flow.brainTotalMs, 1420);

  const ret1 = flow.steps.find((s) => s.id === 'retrieval-r1');
  assert.deepEqual(ret1?.stepTiming, { llmMs: 620, toolsMs: 18 });
  assert.equal(ret1?.logs.find((l) => l.label === 'LLM timing')?.value, '620ms');
  assert.equal(ret1?.logs.find((l) => l.label === 'Tools timing')?.value, '18ms');

  const eval1 = flow.steps.find((s) => s.id === 'evaluate-r1');
  assert.deepEqual(eval1?.stepTiming, { llmMs: 410 });
  assert.equal(eval1?.logs.find((l) => l.label === 'LLM timing')?.value, '410ms');

  const ret2 = flow.steps.find((s) => s.id === 'retrieval-r2');
  assert.deepEqual(ret2?.stepTiming, { llmMs: 410, toolsMs: 22 });

  const eval2 = flow.steps.find((s) => s.id === 'evaluate-r2');
  assert.deepEqual(eval2?.stepTiming, { llmMs: 350, toolsMs: 0 });
  assert.equal(eval2?.logs.find((l) => l.label === 'LLM timing')?.value, '350ms');

  const answer = flow.steps.find((s) => s.kind === 'answer');
  assert.equal(answer?.logs.find((l) => l.label === 'Brain time')?.value, '1.42s');
});
