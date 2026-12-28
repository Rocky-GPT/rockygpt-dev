# rockygpt-dev

The RockyGPT developer control room. It talks to a v4 Brain (`Rocky-GPT/rockygpt`, `services/brain`)
over HTTP and shows what happened inside each answer: why a right answer is right, and why a wrong one
is wrong. It is a sibling of the student site `rockygpt-ui`, and it only runs on a laptop
(`proxy.ts` refuses deployments).

| Page | Shows | Asks |
|---|---|---|
| Ask & Inspect | One question or a whole chat, every step of each answer, a bulk runner, marks and saved runs | `POST /v1/chat` |
| Compare | The laptop Brain and the live Brain side by side, and both websites when switched on | `POST /v1/chat` on both Brains, `POST /api/chat` on both sites |
| Repeat Test | Every question several times, each as a new chat, and if the answers agree | `POST /v1/chat`, 8 at once on the laptop Brain, 2 on the live one |
| Health | If the test Brain is up, and if it is the same as the live one | `GET /health`, `GET /readiness` |

## What it shows is what the Brain sent

A Brain in development adds a `trace` to its reply when a request has `x-rockygpt-diagnostics: 1`, which
this app sends. Production never does. The fields are in `docs/architecture.md` of `Rocky-GPT/rockygpt`.

`lib/answer-story.ts` is the only place that reads the trace. It turns it into the steps on the Pipeline
tab, the reason on each answer ("Checked", "Answer sentence dropped", "Lookups found nothing") and the
list of things worth a look when an answer is wrong. A part that the Brain did not send is called
missing. Nothing is guessed.

`tests/fixtures/brain-replies.json` holds replies of the real Brain code with made-up campus data and a
scripted AI. Make it again when the trace changes.

## Same as live?

The pill on Ask & Inspect and the card on Health compare the code, settings and campus data of the Brain
at `BRAIN_URL` with the live one, from `/readiness` of both. When a Brain is too old to report them, the
answer is "can't tell", never "same".

## Chat memory

Every question carries the chat before it. `lib/chat-request.ts` follows the same rules as the student
site (`buildChatRequest` in `rockygpt-ui` `lib/chat-conversation.ts`). At most 1,000 messages and
100,000 characters travel, the Brain's own limits. The two newest answers go whole or nearly whole,
older ones without the pages they quoted, and what the student wrote before that goes as a list. No
message of the student is left out: their lines get shorter instead. A failed turn is marked. Change
both together. The first step on the Pipeline tab lists the messages that the AI was given.

## Bulk questions

One question on each line, and a line with `---` starts a new chat. The questions of a chat are asked in
order and remember it. Several chats can run at the same time. "Each question alone" sends no memory. The
question sets of the `rockygpt-evals` folder next to this one can be loaded, and show what a good reply
says beside each answer. Frozen sets stay locked.

Every run is saved by itself in `test-runs/runs`, which Git ignores, together with your marks, notes and which
Brain answered. Its name is the time and what it is: `2026-12-27 17.36.34 - 100 questions.json`. "Open a saved run" brings it back.

`test-runs` is a clone of the private repository `rockygpt-test-runs`. Set it up once on each computer, before
the first bulk run there:

```bash
git clone git@github.com:Rocky-GPT/rockygpt-test-runs.git test-runs
```

If you ran a test first, `test-runs` is already there. Rename it, clone, and move its runs into
`test-runs/runs`.

`test-runs/sync` sends your runs and gets those of other computers. It does not push a run that seems to hold
a key or password. This site calls it when a bulk run ends, when you click **Save to GitHub**, and two minutes
after the last change to a run. Run it by hand to get the newest runs from another computer.

On an answer: up and down arrows step through the list, left and right switch tabs, R marks it right and W
marks it wrong.

## Save to GitHub

A bulk run is saved while it runs, and goes to `rockygpt-test-runs` when it ends. **Save to GitHub** does the
same at any time, and also saves the questions you asked by hand, as `<time> - Asked by hand`. The page says
whether the push worked. There is one format, JSON, for someone (often an AI) who has only the file.

The file starts with a `guide` that explains its fields. Then come the runs and whether the Brain matched the
live one, and one line for each question: its number, `why`, `answerStatus`, `suspects`, `records`, `mark`,
`note`, its cost and time, and the Brain's `response`. What the questions share is written once and named by
index: the chat's `messages`, and the search results in `sources` (`lib/run-sources.ts`). Only exact copies
are left out. "Open a saved run" puts them back, and gives the reply exactly as the Brain sent it. Runs saved
before December 27, 2026 have no `format` and hold every reply whole. They still open.

## Running

```bash
npm install
cp .env.example .env
npm run dev
```

It runs at `http://localhost:3100`. Before a pull request: `npm run lint`, `npm run typecheck`, `npm test`
and `npm run build`.

After a new version of the Brain, ask some questions in bulk and run `npm run check:page -- <name of the saved run>`.
It reads every answer and step on the page and compares them with the raw replies, without asking anything. It needs
Chrome; `CHROME=<path>` names another copy of it.

| Variable | Purpose |
|---|---|
| `BRAIN_URL` | The Brain to test. `http://127.0.0.1:8000` when not set. |
| `SERVICE_TOKEN` | That Brain's token, when it has one. Only the server side of this app reads it. |
| `PRODUCTION_BRAIN_URL` | The live Brain for "Same as live?". It has a default. |
| `ROCKYGPT_WORKSPACE_DIR` | The folder that holds `rockygpt-evals` and `local-env.py`. The folder above this one when not set. |

The live Brain's token for Compare and Repeat Test comes from 1Password through `local-env.py`, and stays in
the server process.
