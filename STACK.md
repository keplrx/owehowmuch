# How OweHowMuch fits together

Stage 1, December 2026.

## The pieces

| Piece | What it does | Where |
|---|---|---|
| Phone app | Every screen. Plain HTML, CSS and JavaScript, no framework and no build step | `docs/` on GitHub Pages |
| Shared maths | Reads amounts, splits bills, works out balances. The same file runs on phone and server, so they can't disagree by a cent | `docs/core.js`, copied to `backend/Core.gs` |
| Split switcher | Carries a split between Equally, Amounts, Percent and Shares. The last split you typed is the original; other views are worked out from it, so switching never resets it | `docs/splits.js`, phone only |
| Share screen | Draws the picture and writes the text for your group chat, on the phone | `docs/share.js`, phone only |
| Backend | Checks who you are, checks every bill, saves it | `backend/Code.gs` in Apps Script |
| Data | One Google Sheet, readable columns plus a `json` column the app uses | Your Drive |
| Backups | A copy every night, newest 14 kept | Drive folder `OweHowMuch backups` |

## What happens when someone adds a bill
1. The phone shows the split as you type, using the shared maths.
2. Add bill sends the bill to Apps Script with a one-off id.
3. Apps Script takes a lock so only one save runs at a time, checks the session, and works out the shares again itself.
4. It writes the bill, writes a line in History, and replies with fresh data.
5. If the reply gets lost, sending the same thing again changes nothing: the id shows it's already in.
6. Other phones pick it up when opened, on refresh, or within a minute if already open.

## Rules worth knowing
- Money is whole cents, never decimals inside the code.
- Balances are always added up from the bills, never stored.
- Who pays who is always the fewest payments that clear the group, so you may pay someone you never shared a bill with. Past 12 people with a balance it's close to the fewest.
- Leftover cents go round the table from a starting point set by the bill's id, so it isn't always the same person.
- If two people record the same payment, the second is stopped and shown the new amount.
- If two people edit the same bill, the second is told and nothing is overwritten.
- Deleting hides a bill and can be undone. Every change stays in History.
- Someone can't be taken out of a group while they owe or are owed.

## Privacy and security
- An invite link is a long random code, plus a 6-digit PIN. Five wrong PINs lock that person for 15 minutes. A sign-in lasts 90 days.
- Codes, PINs and sign-ins are stored as fingerprints that can't be turned back. The one exception is your own code, on the Start tab.
- The backend address is only in invite links, never in this repo.
- **You can read everything in the Sheet, including groups you aren't in.** The app tells friends this in Settings.
- Everyone in the app can see everyone's name.
- The site shares its address with your other GitHub Pages sites, so it only ever touches storage named `ohm`.

## Who built what
- Spec, shared maths, phone app, full run-through test: Claude, main session
- Backend, stand-in for Google, backend tests: agent 1, [report](reports/backend.md)
- Review by an agent that wrote none of it: agent 2, [report](reports/review.md)

## What's tested, and what isn't
Tested: the splitting maths (100,000 random bills), every backend action, 700 random operations in a row, and a full run on iPhone- and Android-sized screens with lost replies, server errors, two people editing or settling at once, two people sharing a browser, replaced invite links, and no signal.

Not tested: anything on real Google or a real phone. Step 4 of [SETUP.md](SETUP.md) covers the parts most likely to surprise.

## Still to come
- **Stage 2**: several currencies in one group with saved rates (simplified debts are done)
- **Stage 3**: receipt photos in Drive, itemised bills with GST and service charge
- **Stage 4**: adding bills offline, recurring bills, CSV export
