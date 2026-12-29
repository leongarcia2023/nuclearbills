# State Nuclear Bills

[leonmgarcia.com/nuclearbills](https://leonmgarcia.com/nuclearbills/) tracks bills in the state legislatures that are about nuclear power, or would change conditions for it without saying so. It is rebuilt every night. You can follow bills and get an email when they move.

Built by León Garcia.

## What happens each night

Times are UTC.

1. **Scrape** (about 05:34, `.github/workflows/nightly.yml`). A scheduled Claude task on León's plan starts it with `node reader/tonight.mjs scrape`, at 9:34 PM Pacific. GitHub's own schedule is only the backup, because it has started runs here 10 to 13 hours late. One job per state runs [Open States](https://github.com/openstates/openstates-scrapers)' scraper for each current session, at the pace they set for that legislature. Then it downloads the text of every bill that is new or has a new version (`engine/scrape.mjs`).
2. **Rules** (`engine/rules.mjs`). Keyword rules read all of that text, for free. Anything that names nuclear, or touches the energy law nuclear power lives under, goes on. The rules only ever send a bill on or leave it out for lack of any sign. They never overrule a reading.
3. **Merge** (`engine/merge.mjs`). Every state's results become one snapshot in `data/`, along with what changed since yesterday. What still needs reading goes to the `queue` branch.
4. **Read** (about 12:20). A scheduled Claude task on León's plan clones this repository and runs `reader/tonight.mjs`. Small agents on Claude Sonnet, a mid-size model, first screen titles and key passages, then read what is left and write the verdict, headline, summary, effect and quote. A law they can't judge gets a second look the next night, by Claude Opus with more of its text. The script checks every answer, including that each quote is really in the bill, and sends bad ones back. The results are pushed on a `claude/readings-...` branch.
   When a bill has a new version, Claude is shown what is different, sentence by sentence (`amendment` in `engine/texts.mjs`), and says in one sentence what that changes for nuclear. Of a law it also lists what a company can get from it.
5. **Publish** (`.github/workflows/publish.yml`). Checks the answers again, saves them, builds the site, publishes it, and tells the alerts Worker, which sends the morning's emails. If no reading arrives, it still publishes and sends at 13:40. If GitHub skipped the night's scrape, the reading task notices and starts it.

Nothing here calls the Claude API, and there is no API key. A bill is read once, and again only when its text really changes. Of a very long one, Claude reads the passages that matter most (`excerpt` in `engine/texts.mjs`): a limit on new reactors being lifted or added, then what the law does about nuclear, then what it does to the power business around it. Of a state budget it reads only the lines that name nuclear, and who gets the money.

Bills that share wording with one in another state are linked to it (`linkTwins` in `engine/merge.mjs`). That compares whole texts, so a page or two borrowed inside a long bill can still go unseen. Within a state, two bills count as nearly the same only if two of three agree: their titles, their wording, and what Claude says they do. Otherwise they are shown as different changes to the same law.

## Sessions that are over

Most legislatures sit for a few months, so for much of the year a state has nothing filed. `engine/past.mjs` (`.github/workflows/look-back.yml`, by hand and on the 9th of each month) goes back over every session since January 2025 by way of LegiScan. It keeps every bill whose title or summary names nuclear, the laws whose text touches it, and, a dozen more for each state every time it runs, the energy bills that died with nuclear in their text. The map can show those sessions, the current ones, or both. In a state whose next session hasn't opened it shows the day it does, so a 0 means the bills were searched and none matters.

## State by state

[leonmgarcia.com/nuclearbills/states](https://leonmgarcia.com/nuclearbills/states/) sets the states side by side. `engine/profiles.mjs` puts it together from the bills and three files:

- `data/answers.json` answers the same three questions for every state: can you build a reactor, who can pay for it before it runs, and does nuclear count as clean. Each answer links to its source. One with a `by` has been checked by that person or group, and Claude can't write over it.
- `data/decisions.json` logs what utility commissions, governors and state agencies decide. A scheduled Claude task adds to it each weekday.
- `data/programs.json` says whether each state program is taking applications, and lists the ones that laws from before 2025 set up. A scheduled Claude task opens the agencies' pages once a month.

What a state offers comes from its laws as Claude reads them (`o` in `data/readings.json`). How many of its nuclear bills became law is counted from the bills, companions once.

To add to any of the three from a Claude Code session, run `node reader/log.mjs rules decisions` (or `programs`, or `answers`) and follow what it prints. The script checks each entry and sends it on a `claude/notes-...` branch, and the site takes it from there. Editing the file by hand works too. When a law that lifts or adds a ban on reactors is signed, change that state's `build` answer.

## What is in here

| | |
| --- | --- |
| `engine/` | The nightly pass. `rules.mjs` decides what gets looked at. `states.mjs` holds each state's quirks. `past.mjs` looks back. |
| `reader/` | The reading session's script, and the instructions Claude reads by (`triage.md`, `read.md`, and `second.md` for a second look). `log.mjs` and `log.md` are for what isn't in a bill. |
| `site/` | The two pages. `engine/site.mjs` adds the data, the spreadsheets, the RSS feeds and the hearings calendar. |
| `worker/` | The email alerts: a Cloudflare Worker with a small database. |
| `data/` | The bills, their changes, each state's last check, every reading, and the three files above. |
| `test/`, `worker/test/` | `npm test` in each folder. |

## States that need help

Four legislatures give out their bills only with a key (New York, Indiana, DC, Arkansas), and Illinois turns away automated visits. A free [LegiScan](https://legiscan.com/legiscan) key covers all five. It also fills in for the others: everything on a night a site doesn't answer, the rest of the list when a scraper runs out of time, and a regular session once it is over (`engine/legiscan.mjs`, and `complete` in `engine/scrape.mjs`). Add it as a repository secret named `LEGISCAN_API_KEY`. Without it those states show as "not checked yet".

Virginia and California don't allow their texts to be downloaded, so their bills are first judged from the legislature's own summary, and LegiScan lends the texts of the ones that matter (`borrowTexts`).

`AHEAD` in `engine/states.mjs` lists sessions that Open States hadn't added yet in December 2026. If a new special session or legislature is missing, add it there.

## Running it

A single state, or a few, on GitHub: Actions, Nightly, Run workflow, and type `TX,VA`. To read what is waiting by hand, in any Claude Code session in this repository:

```
node reader/tonight.mjs start
node reader/tonight.mjs next     # until it says DONE
node reader/tonight.mjs push
```

To have bills read again, put `"redo": true` on their readings in `data/readings.json`. The next pass cuts their passages anew and queues them, and the page keeps what it says until the new answer is in. For a finished session that is the next look back.

The alerts Worker runs on Cloudflare as [nuclearbills.pages.dev](https://nuclearbills.pages.dev/api/health). To update it, run `npm run build` in `worker/` and upload `dist/nuclearbills.zip` in the Cloudflare dashboard (Workers & Pages, nuclearbills, Create deployment). It has two settings there: the D1 binding `DB` and the secret `RESEND_API_KEY`. It makes its own tables and its own signing key.

## Using the data

`https://leonmgarcia.com/nuclearbills/data/bills.json`, `/nuclear-bills.csv`, `/feed.xml`, `/feeds/tx.xml` and `/hearings.ics` are rebuilt every morning, along with `/data/states.json`, `/state-offers.csv` and `/state-answers.csv`. The bills are public records. The summaries and verdicts are Claude's and can be wrong, so check a bill's text before relying on one.
