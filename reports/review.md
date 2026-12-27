# Independent review (stage 1)

> **Afterwards:** findings 1 to 13, 15 and 16 were fixed. 14 is partly fixed: people you left out stay out, but switching split type still starts from an even split. The serious ones have tests in `tests/e2e.py` and `tests/backend.test.js`. Line numbers below refer to the code before the fixes.

Method: read all the code; ran `npm test` (46 pass) and `tests/e2e.py` (pass); then about 20 Playwright probes in Chromium against the dev server (scripts in `/tmp/review`). Nothing was run on real Google, a real iPhone or a real Android phone.
"Confirmed" means I reproduced it. Fixes marked (tried) were tested by serving a patched `app.js`; the repo is unchanged.

Verdict: the backend held up well. The phone app isn't ready for friends until 1 to 7 are fixed.

## High
**1. Lost reply, then an edit, leads to the same bill twice.** Confirmed. `docs/app.js:108-113`
- Add a $100 bill, lose the reply, change it to $120, tap Add bill. It says "Someone changed this" (nobody did). "Load their version" opens a blank form, because the draft is deleted and the screen is still `#/add/...`. Retype it and both $100 and $120 are saved.
- Fix: when a create (`baseVersion` 0) conflicts, sync and go to `#/edit/<id>`, with the message "Your first try did save" (tried). New groups have the same path: open `#/group-edit/<id>`.

**2. "Payment recorded" when nothing was.** Confirmed. `docs/app.js:366`, same cause at `:278` and `:388`
- Settle $200, lose the reply, go back; sync shows it did save. Later a new $40 debt appears between the same two. Settle up opens the old draft ($200). Tap Record payment: the server sees a repeat, the app says "Payment recorded", and the $40 is still owed.
- For bills, the next "Add a bill" opens filled with the one already saved, then conflicts and has to be retyped.
- Fix: when opening a create form, drop the draft if its id is already in `state` (tried for bills and payments).

**3. Settle up offers an old amount.** Confirmed. `docs/app.js:366`
- Open Settle up at $50, go back, add a bill so the debt is $200, open it again: still $50.
- Fix: keep `owed` in the draft and drop the draft when it no longer matches (tried).

**4. Two people can record the same payment.** Confirmed. `docs/app.js:362-376`
- Both phones open Settle up for $50 and both save. Farid paid once, but now Nash "owes" Farid $50. Even after Farid's phone had synced Nash's payment, the open form still said $50 and saved.
- Fix: on submit, `sync`, recalculate the debt, and if it differs from the draft's `owed`, stop and say "This changed while you were here" with the new amount. Two taps in the same second could still pass; closing that needs a server check.

**5. A new link looks dead on a phone still signed in with the old one.** Confirmed. `docs/app.js:77-80, 477`
- Reissue Farid's link, open it on Farid's phone: "This invite link no longer works". The old session's sync fails and `signedOut()` draws the old invite over the new one. Reloading works. It also happens part way through typing the PIN if the old session syncs then.
- Fix: in `signedOut()`, clear the session but don't redraw if the address holds a different invite (tried).

**6. On iPhone, a reissued person is shut out every time they open the icon.** Confirmed in Chromium with `navigator.standalone` faked; assumes the icon keeps the `#i=` part, as the app intends. `docs/app.js:448`
- The icon still holds the old link. They paste the new one, choose a PIN and get in. Every later launch says "no longer works", though their session is still saved. This hits the owner after `resetOwner` too.
- Fix: before line 448, `if (inv && S && isIOS && standalone) return go('/', true);` (tried). The install steps should also say to delete the old icon after a new link.

**7. One person can see another's groups and bills.** Confirmed, needs two tabs in one browser. `docs/app.js:6, 66, 78`, `docs/api.js:6`
- Tab A is Wei, still open. Tab B joins as Farid. Tab A syncs and saves Wei's data over Farid's. Reopen as Farid: Wei's bills, "Signed in as Wei". Refresh doesn't fix it, because `rev` matches and the server answers "unchanged". Saves then go in under Farid's name. It stays until any other write happens.
- Fix: save the token's session with the state and ignore the state at start-up if they don't match; and don't write `ohm.state` when the stored token isn't this tab's. This also fixes 10.

## Medium
**8. Someone can be removed while still in a debt, and it then can't be settled.** Confirmed. `backend/Code.gs:640-646`
- Wei owes Farid $10 and Nash owes Wei $10, so Wei's balance is 0 and removal is allowed. The group still says "You owe Wei $10", with a Settle up button that always fails: "Someone on this bill isn't in the group". Wei can no longer see the group.
- Editing or restoring an old bill that includes a former member gets you to the same place (also confirmed).
- Fix: check `Core.debts(bills)` instead of balances (change SPEC.md first). For former members, hide Settle up and say "Add Wei back to settle this".

**9. "You're all square" when you aren't.** Confirmed. `docs/app.js:199, 229, 188`
- You owe Farid $10 in one group and Wei owes you $10 in another. The headline says "You're all square" directly above "You owe Farid $10". The same can happen inside one group.
- Fix: build the headline from the debts list: total owed to you and total you owe. If you prefer the net, only say "all square" when there are no debts.

**10. An old tab signs out a newer one.** Confirmed. `docs/app.js:78`
- A tab with a revoked session wakes, gets `auth`, and wipes the new session in shared storage. On Android the browser and the installed app share storage, so a new link can trigger this.
- Fix: only clear storage if the stored token is this tab's.

**11. Leaving a form while it saves goes wrong quietly.** Confirmed. `docs/app.js:102-106, 346`
- If the save fails after you tap Back, nothing is shown, so you think the bill is in. The draft survives, but only until the app closes.
- If it succeeds while you're typing the next bill, that new bill is wiped and you're moved to the group page.
- Fix: in `save()`, if the form is no longer on screen, show a toast on failure, and on success don't navigate. Give each new form its own draft once the first is sending.

**12. A Pages outage can blank the app despite a saved copy.** Confirmed with a 503 on `app.js`. `docs/sw.js:13, 18`
- The service worker only falls back on a network failure, not an error reply. Fix: if there is a saved copy and `!r.ok`, use the saved copy.

## Low
**13. Opening someone else's invite, or a dead one, while signed in has no way back.** Confirmed. `docs/app.js:128-130, 159`. Your session is safe, but there's no button. A sync that brings new data also redraws the PIN screen and loses the first PIN entry. Fix: add "Back to my groups" when `S` exists, and skip `refresh()` while an invite is open.
**14. Changing split type drops choices.** Confirmed. `docs/app.js:320-331`. Untick Wei before typing an amount, tap Amounts then Equally: Wei is ticked again. 70/20/10 in Amounts becomes 1/1/1 in Shares and an even split if you switch back. It's visible on screen and always adds up. Fix: keep `d.on` when `input()` is empty, and keep each type's typed values.
**15. A slow connection during an update can mix old and new files.** Suspected. `docs/sw.js:17`. Each file has its own 2.5 s limit. Fix: put a version on the script addresses (`app.js?v=2`) and match it exactly.
**16. Every screen has the same page title.** Confirmed. Set `document.title` in `route()` for screen readers.

## Checked and fine
- Same details resent: one bill only. Late sync replies don't replace newer data. Conflicting edits never overwrite.
- JPY: odd amounts split, edit, part-settle and reopen correctly; "1000.5" is refused. Every total in the probes added up.
- Removed from a group while adding a bill: refused clearly, nothing saved, group disappears.
- Edit forms include former members and keep their shares.
- Service worker: opens offline at the site address, removes only `ohm-*` caches, leaves another site's cache alone.
- Served as `https://keplrx.github.io` with stubbed Google replies: the content security policy blocks nothing, and requests go as `text/plain` with no preflight.
- Read in code: bill text can't inject HTML; other people's groups, hashes and opIds aren't sent to phones; writes lock, flush, then unlock.
- Text contrast is 5.7:1 or better on the 11 main colour pairs. The six main screens have no unlabelled fields.

## Only a real run can settle
- Redirect: Google documents that replies come via `script.googleusercontent.com`. The policy allows it and `fetch` follows redirects, but the test server never redirects, so cross-site access is untested.
- Whether iOS keeps `#i=...` in the icon once the manifest is removed. I found no official source. If it doesn't, people see the paste box and can still get in.
- The leading apostrophe with `setValues` and `appendRow`, and the Start formula. SETUP step 4.3 (`=1+1`) covers the first; B5 showing a link covers the second.
- `getActive()` in the web app and timer. The manifest now asks for full `spreadsheets` access, so the `currentonly` doubt in `reports/backend.md` is out of date.
- Load looks fine on paper: consumer accounts get 30 simultaneous runs and 50,000 property reads and writes a day.
