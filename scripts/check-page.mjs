/**
 * npm run check:page -- "<run name>"
 *
 * Opens a saved bulk run on this page in a Chrome window without a screen, clicks through every answer and step,
 * and compares what stands there with the raw replies in the same file: the text, memory, records found and used,
 * AI calls, cost and data version. It asks no question, and prints only counts and what differs.
 * Run it after a new version of the Brain, because a renamed field would leave a part of the page empty or wrong.
 */

import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unpackReply } from '../lib/run-sources.ts';

const run = process.argv[2];
if (!run) throw new Error('Name a saved run, such as "2026-12-23 13.18.52 - 20 questions".');
const ui = process.env.UI || 'http://localhost:3100';
const bin = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = process.env.PROFILE || path.join(tmpdir(), 'rockygpt-check-page');
const KEY = 'rockygpt-dev.ask-session.v1';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const saved = await (await fetch(`${ui}/api/local/runs?run=${encodeURIComponent(run)}`)).json();
if (!Array.isArray(saved.turns)) throw new Error('no such run');

const chrome = spawn(bin, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--use-mock-keychain', '--window-size=1600,1000',
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

try {
  const address = await new Promise((done, fail) => {
    let log = '';
    setTimeout(() => fail(new Error('Chrome did not start: ' + log.slice(-300))), 20000).unref();
    chrome.on('error', fail);
    chrome.stderr.on('data', (part) => {
      log += part;
      const hit = /ws:\/\/[^\s]+/.exec(log);
      if (hit) done(hit[0]);
    });
  });
  const pages = await (await fetch(`http://${new URL(address).host}/json`)).json();
  const socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
  await new Promise((done) => { socket.onopen = done; });
  let id = 0;
  const open = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) { open.get(message.id)(message); open.delete(message.id); }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description?.slice(0, 200));
  };
  const send = (method, params = {}) => new Promise((done) => { open.set(++id, done); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (fn) => {
    const { result } = await send('Runtime.evaluate', { expression: `(${fn})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  // The page opens the runs that its tab remembers, so the list of saved runs stays closed.
  const session = JSON.stringify(JSON.stringify({ turns: [], runs: [run], message: '' }));
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.protocol === 'http:') sessionStorage.setItem('${KEY}', ${session})` });
  await send('Page.navigate', { url: ui });
  const until = Date.now() + 60000;
  while (await evaluate(() => document.querySelectorAll('[data-turn-id]').length).catch(() => 0) < saved.turns.length) {
    if (Date.now() > until) throw new Error('the rows did not appear');
    await sleep(300);
  }
  await sleep(1500);

  const seen = await evaluate(async () => {
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const tab = (name) => [...document.querySelectorAll('[role=tab]')].find((el) => el.textContent.startsWith(name));
    const panel = () => document.querySelector('[role=tabpanel]');
    const marks = ['Used', 'Added as proof', 'Picked, not shown', 'Not picked'];
    const rows = [];
    const count = document.querySelectorAll('[data-turn-id]').length;
    for (let at = 0; at < count; at++) {
      document.querySelectorAll('[data-turn-id]')[at].click();
      await wait(60);
      tab('Answer').click();
      await wait(60);
      const answer = panel().textContent;
      tab('Pipeline').click();
      await wait(60);
      const why = panel().querySelector('section').textContent;
      const cards = {};
      const steps = panel().querySelector('ol').children.length;
      for (let step = 0; step < steps; step++) {
        panel().querySelector('ol').children[step].querySelector('button').click();
        await wait(40);
        for (const pill of panel().querySelectorAll('span.font-mono.font-semibold')) {
          const mark = pill.nextElementSibling?.textContent;
          if (marks.includes(mark)) cards[pill.textContent] = [...new Set([...(cards[pill.textContent] ?? []), mark])];
        }
      }
      rows.push({ row: document.querySelectorAll('[data-turn-id]')[at].textContent, answer, why, cards });
    }
    return { rows, warning: /could not be opened|could not be saved/.test(document.body.textContent) };
  });

  const listed = (output) => {
    try {
      return Object.values(JSON.parse(output).all_names ?? {}).flatMap((group) => Object.keys(group));
    } catch {
      return [];
    }
  };
  const letters = (text) => text.replace(/\]\([^)]*\)/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  let same = 0;
  let points = 0;
  let exact = 0;
  const wrong = [];
  saved.turns.forEach((turn, at) => {
    const page = seen.rows[at];
    const reply = unpackReply(turn.response, saved.sources) ?? {};
    const trace = reply.trace ?? {};
    const check = trace.check ?? {};
    const bad = [];
    const is = (name, value) => { points++; if (!value) bad.push(name); };
    const refs = new Set((trace.tools ?? []).flatMap((tool) => (tool.records ?? []).map((item) => item.ref)));
    // A picked name counts as a record. The Brain listed it without its record.
    const names = new Set((trace.tools ?? []).flatMap((tool) => listed(tool.output)));
    for (const { ref } of [...(check.items ?? []), ...(check.proofs ?? [])]) if (names.has(ref)) refs.add(ref);
    const picks = (check.items ?? []).filter((item) => refs.has(item.ref));
    const shown = new Set(check.published ? picks.filter((item) => item.shown).map((item) => item.ref) : []);
    const proofs = check.published ? check.proofs ?? [] : [];
    const named = proofs.every((proof) => proof.ref);
    if (named) exact++;
    is('question', page.row.startsWith(turn.question));
    const memory = turn.request.messages.length - 1;
    is('memory', memory ? page.row.includes(`remembers ${memory}`) : !page.row.includes('remembers'));
    is('answer text', reply.answer ? letters(page.answer).includes(letters(reply.answer)) : page.row.includes(turn.failure ?? ''));
    if (refs.size) {
      const [, used, found] = /(\d+) of (\d+) records used/.exec(page.why) ?? [];
      is(`found ${found}, sent ${refs.size}`, Number(found) === refs.size);
      const low = named ? new Set([...shown, ...proofs.map((proof) => proof.ref)]).size : shown.size;
      is(`used ${used}, sent ${low}`, Number(used) >= low && Number(used) <= (named ? low : shown.size + proofs.length));
      is('all records on the page', JSON.stringify(Object.keys(page.cards).sort()) === JSON.stringify([...refs].sort()));
      for (const [ref, marks] of Object.entries(page.cards)) {
        const picked = picks.some((item) => item.ref === ref);
        const proof = proofs.some((item) => item.ref === ref);
        const want = shown.has(ref) ? ['Used'] : picked ? ['Picked, not shown'] : proof ? ['Added as proof']
          : proofs.length && !named ? ['Not picked', 'Added as proof'] : ['Not picked'];
        is(`${ref} is "${marks}", sent "${want}"`, marks.length === 1 && want.includes(marks[0]));
      }
    }
    if (trace.calls_made) is('AI calls', page.why.includes(`${trace.calls_made} AI call`));
    if (trace.spent_nusd) is('cost', page.why.includes(`$${(trace.spent_nusd / 1e9).toFixed(4)}`));
    if (reply.release_version) is('data version', page.why.includes(`data ${reply.release_version}`));
    if (bad.length) wrong.push(`turn ${at}: ${bad.join('; ')}`);
    else same++;
  });
  console.log(`${same} of ${saved.turns.length} answers: the page shows what the Brain sent (${points} points compared, no guess needed in ${exact})`);
  wrong.forEach((line) => console.log('DIFFERENT ' + line));
  console.log(`page errors: ${errors.length}${errors.length ? ' ' + errors[0] : ''}, storage warning: ${seen.warning}`);
  socket.close();
} finally {
  chrome.kill();
}
