# Backend report (stage 1)

Status: every action in SPEC.md is built and all 46 tests pass (38 backend, 8 shared maths) at the time of writing. It has only ever run against a mock. Nothing has touched Google yet.

## Files
- `backend/Code.gs`: the whole backend. You run three functions by hand: `setup`, `resetOwner`, `backup`.
- `backend/Core.gs`: generated from `docs/core.js`. Don't edit it.
- `backend/appsscript.json`: settings and permissions.
- `tests/gas-mock.js`: stand-in for Google that runs the real `.gs` files in memory.
- `tests/dev-server.js`: whole app on your machine. `node tests/dev-server.js [port]`, or `PORT` and `DELAY_MS`.
- `tests/backend.test.js`: the tests.

## How a request flows
1. `doPost` checks size, JSON and action name.
2. Writes, and every PIN attempt, take the script lock (15 s wait, then `busy`). Reads don't lock.
3. The token finds the session, then the person. Each tab is read at most once.
4. Input is checked field by field into a new record. Unknown fields are dropped. Shares are always recalculated.
5. Order of saving: record, History line, flush, `rev`, reply, unlock.
6. A repeated `opId` writes nothing new, but adds the History line if a crash lost it, and bumps `rev`.

## Sheet layout
People, Groups, Expenses, Sessions, History: readable columns, then `json`. Only `json` is read back, so editing a readable cell changes nothing.
Every cell is written with a leading apostrophe, so all of it is text, amounts included.
Start: B3 = your /exec link, B4 = your private code, B5 = your invite link. The code is in plain sight there, so never share the Sheet.

## Permissions
- `spreadsheets`: to read and write the Sheet. (Changed after this report from the narrower `currentonly`, which was less certain to work in a web app; `drive` already covers Sheets.)
- `drive`: to copy the Sheet nightly and bin old copies. Broad (it covers all your Drive), but copying needs it.
- `script.scriptapp`: to install the nightly timer.

## Decisions, and where the spec was unclear
- `history {id}` takes an expense id or a group id. `by` is a person id. Actions for those: created, edited, archived, unarchived, deleted, restored.
- Someone else's group or expense → `forbidden`, with no `current`. An unknown id → `notfound`.
- The fifth wrong PIN itself returns `locked`. After 15 minutes you get five fresh tries. A badly formed PIN is `invalid` and isn't counted.
- `rev` moves on every write, taken literally: sign-ins, sign-outs and wrong PINs too. The cost is an extra sync.
- Ids that JavaScript already uses (`constructor`, `__proto__`) are refused. Random ids never hit this.
- A deleted expense must be restored before editing. Delete and restore are also refused in archived groups. Renaming an archived group is allowed.
- A settlement must be `exact`, one payer to one different person, and still needs a description.
- Zero entries in `payers` and `splitInput` are dropped. `equal` weights are stored as 1.
- Line breaks in text, notes included, become spaces. Invisible direction-changing characters are removed.
- Reissuing the owner's own code works, signs them out, and updates the Start tab.
- Switching someone off doesn't revoke sessions. Switching them back on makes old sign-ins work again; use reissue to close them.
- Restoring a deleted bill can give someone who has left the group a balance again. The spec allows it.
- An expense in the Sheet that doesn't add up is treated as damaged: skipped and logged.

## What the tests cover
Every action and error code; PIN locking; bad tokens; repeats and crashes at each saving step; conflicts; outsiders, the owner included; hostile input; formula injection; leaving with a balance; switched-off people; tampered shares; damaged cells; setup re-run; backup pruning; no secrets in replies, logs or History; 700 random actions with balances summing to zero throughout.
The mock also fails a test if anything is written without the lock or unlocked before a flush. I broke the code nine ways on a copy, and the tests caught all nine.

## Not verified
- Anything on real Google: the permission screen, the apostrophe trick with `setValues` and `appendRow`, the Start formula, the backup copy, the timer firing.
- The Start formula uses commas. A Sheet set to a comma-decimal locale may need semicolons.
- Real speed, Google's daily quotas, and real simultaneous requests. The mock handles one at a time.
- Google's redirect and CORS behaviour. The dev server answers directly.

## Known risks
- Restoring: copy rows from a backup into the ORIGINAL Sheet. A backup used as the live Sheet has no `PEPPER`, so every link, PIN and token would stop working.
- Backups hold the owner's code, private groups and a copy of the script. Keep the folder private.
- The owner can read every group in the Sheet itself, even ones the app hides. Tell friends.
- Sorting or deleting rows by hand while someone is saving could overwrite the wrong row.
- A damaged expense row disappears from balances. The only sign is in the script's log.
- Sessions never expire, and History and Sessions only grow. Loading history will slow down over time.
- Anyone holding a friend's link can lock that friend out for 15 minutes at a time. Reissue fixes it.
- Before a first PIN is set, whoever opens the link first owns that account.
- After a group is renamed, old expense rows show the old name until they are next saved. Display only.

## For the frontend
- Seed `Core.split` with the expense id or previews can differ by a cent. New opId per change; the same opId only for a true resend.
- If a reply is lost and someone else edits before the resend, you get `conflict`, though your change did go in. Compare with `current` or check history.
- `addPerson` conflict: `current` is a person. If they show as not joined, offer reissue.
- Treat a non-JSON or HTTP 500 reply as "try again" with the same opId. Google sends HTML when it breaks.
- `reissue` and `setActive` have no opId. A resent reissue makes another code; the last one received is the live one.
- A groupmate's id can be missing from `people` if their row is damaged. Show a placeholder.
- Text limits count JavaScript string length, so an emoji is 2 or more.
- Test switches: `POST /__test/fail?n=2` (HTTP 500, nothing saved), `POST /__test/drop?n=1` (saved, then cut off).
