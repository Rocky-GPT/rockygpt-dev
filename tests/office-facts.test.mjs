import assert from 'node:assert/strict';
import test from 'node:test';
import { absenceText, countFacts, readFacts, readHours, scheduleAbsenceLines } from '../lib/office-facts.ts';

const facts = {
  entity: { id: 'a', kind: 'office', name: 'Admissions' },
  properties: [
    { key: 'phone', status: 'known', values: [], assertions: [] },
    { key: 'email', status: 'unknown', values: [], assertions: [] },
    { key: 'fax', status: 'unknown', values: [], assertions: [] },
    { key: 'hours', status: 'conflicting', values: [], assertions: [] },
    { key: 'offices', status: 'not_published', values: [], assertions: [] },
  ],
  sources: [
    { freshness: 'fresh', citation_urls: [] },
    { freshness: 'stale', citation_urls: [] },
    { freshness: 'unknown', citation_urls: [] },
  ],
  evidence_count: 1,
  caveats: [],
  complete: true,
};

test('counts known, confirmed-not-published and several-valued properties and stale sources from the payload', () => {
  assert.deepEqual(countFacts(facts), {
    total: 5,
    known: 1,
    notPublished: 1,
    several: 1,
    sources: 3,
    stale: 1,
    freshnessUnknown: 1,
  });
});

test('a body that is not facts is not read', () => {
  assert.equal(readFacts(null), null);
  assert.equal(readFacts('text'), null);
  assert.equal(readFacts([]), null);
  assert.equal(readFacts({ ...facts, properties: undefined }), null);
  assert.equal(readFacts({ ...facts, entity: null }), null);
  assert.equal(readFacts(facts), facts);
});

test('hours read as weekday spans with published notes, and invalid shapes return null', () => {
  const week = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
    .map((day) => ({ day, hours: '8:30am-4:30pm' }))
    .concat([
      { day: 'Saturday', hours: 'Hours unavailable' },
      { day: 'Sunday', hours: 'Hours unavailable' },
    ]);
  const parsed = readHours({
    schedule: 'Registrar',
    days: week,
    notes: ['Fall/Spring Hours: 8:30 A.M. - 4:30 P.M.'],
  });
  assert.equal(parsed.schedule, 'Registrar');
  assert.deepEqual(parsed.runs, [
    { days: 'Monday to Friday', periods: [{ label: null, time: '8:30am-4:30pm' }] },
    { days: 'Saturday and Sunday', periods: [{ label: null, time: 'Hours unavailable' }] },
  ]);
  assert.deepEqual(parsed.notes, ['Fall/Spring Hours: 8:30 A.M. - 4:30 P.M.']);
  assert.equal(readHours('8:30'), null);
  assert.equal(readHours({ days: [{ day: 'Monday' }] }), null);
});

test('absence helpers format scope and schedule omissions', () => {
  assert.equal(
    absenceText({ scope: 'campus_wide', reason: 'Not listed on page', current: false }),
    'Scope: campus wide. Not listed on page. Review is not current'
  );
  assert.deepEqual(
    scheduleAbsenceLines({
      validity_absence: { valid_until: { status: 'not_published', reason: 'No end date posted' } },
      days: [{ day: 'Sunday', status: 'not_published', absence: { scope: 'weekly', reason: 'Closed' } }],
    }),
    ['End date: Not published. No end date posted', 'Scope: weekly. Closed']
  );
});
