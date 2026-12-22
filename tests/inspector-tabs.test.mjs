import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectorTabs, neighborTab, restoredTab } from '../lib/inspector-tabs.ts';

const tabs = inspectorTabs({ live: false, sources: 2 });

test('a turn has Answer, Pipeline, Sources and Raw, and no count before its reply is in', () => {
  assert.deepEqual(tabs.map((tab) => tab.id), ['answer', 'pipeline', 'sources', 'raw']);
  assert.equal(tabs.find((tab) => tab.id === 'sources').count, 2);
  assert.equal(inspectorTabs({ live: true, sources: 0 }).find((tab) => tab.id === 'sources').count, undefined);
});

test('a saved tab is restored, and an older name opens the tab that shows the same thing now', () => {
  assert.equal(restoredTab('raw'), 'raw');
  assert.equal(restoredTab('request'), 'raw');
  for (const old of ['trace', 'packet', 'lookups', 'timing']) assert.equal(restoredTab(old), 'pipeline');
  assert.equal(restoredTab('nonsense'), undefined);
  assert.equal(restoredTab(undefined), undefined);
});

test('the arrow keys step to the next tab and wrap round at the ends', () => {
  assert.equal(neighborTab(tabs, 'answer', 1), 'pipeline');
  assert.equal(neighborTab(tabs, 'sources', -1), 'pipeline');
  assert.equal(neighborTab(tabs, 'raw', 1), 'answer');
  assert.equal(neighborTab(tabs, 'answer', -1), 'raw');
});
