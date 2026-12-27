# OweHowMuch: spec (stage 1)

Split bills with friends. Static web app in `docs/` (GitHub Pages), Apps Script backend in `backend/`, data in one private Google Sheet.
This file is the contract between the two halves. Change it before changing either side.

## Rules that never bend
1. Money is an integer count of the currency's smallest unit ("minor"). No floats, anywhere.
2. The server recomputes every split with `Core.split`. It never trusts shares sent by a phone.
3. Balances are always calculated from expenses, never stored.
4. Every write takes the script lock, carries an `opId`, and is safe to send twice.
5. Nothing is hard-deleted. Every change appends to History.
6. The repo is or may become public: no backend address, codes, PINs, tokens, Sheet IDs or emails in it.
7. The site shares an origin with other sites. Only touch localStorage keys starting `ohm.` and caches starting `ohm-`.

## Shared maths
`docs/core.js` is the only copy to edit. `npm run build` copies it to `backend/Core.gs`. It defines a global `Core` and, in Node, `module.exports`.

## Records (canonical JSON)
Person   `{id, name, role:'owner'|'friend', active:true, codeHash, pinHash:null|str, pinSalt, fails:0, lockedUntil:0, createdAt, opId}`
Group    `{id, name, currency, memberIds:[], archived:false, version, createdBy, createdAt, updatedBy, updatedAt, opId}`
Expense  `{id, groupId, type:'expense'|'settlement', description, amount, currency, date:'YYYY-MM-DD', payers:{personId:minor}, splitType:'equal'|'exact'|'percent'|'shares', splitInput:{personId:int}, shares:{personId:minor}, note, deleted:false, version, createdBy, createdAt, updatedBy, updatedAt, opId}`
Session  `{tokenHash, personId, createdAt, revoked:false}`
Timestamps are ms since epoch. Ids are client-made, `/^[A-Za-z0-9_-]{8,40}$/`.

splitInput: equal → 1 for each person included; exact → minor amount; percent → basis points summing to 10000; shares → whole weights 0..1000.
A settlement is `payers:{from:amount}`, `splitType:'exact'`, `splitInput:{to:amount}`; the same balance maths then covers it.

## Sheet tabs
People, Groups, Expenses, Sessions, History, plus Start. Readable columns come first for humans; the last column `json` is the only one the script reads back. Readable text is written so Sheets can never treat it as a formula, date or number.

## Transport
POST to `https://script.google.com/macros/s/<deploymentId>/exec`, body JSON sent as `text/plain;charset=utf-8` (avoids a CORS preflight, which Apps Script can't answer).
Reply always JSON: `{ok:true,...}` or `{ok:false, error:<code>, message:<plain English>}`. No stack traces to clients.
doGet returns a harmless plain page and no data.

Error codes: `auth` `locked` (+`retryAt` ms) `pin` (+`left` tries) `invalid` `conflict` (+`current` record) `forbidden` `notfound` `changed` `busy` `server`.

## Invite link
`https://keplrx.github.io/owehowmuch/#i=<deploymentId>.<code>`: after `#`, so it is never sent to GitHub. `code` is 32 url-safe random chars. Only HMACs of code, PIN and token are stored, keyed by script property `PEPPER`.

## Actions
Public:
- `hello {code}` → `{name, hasPin}`; unknown or inactive → `auth`
- `join {code, pin}` → `{token, state}`. PIN is exactly 6 digits. First join sets it; later joins check it. 5 wrong → locked 15 min. A correct PIN while locked is still refused.

With `token` (inactive person, revoked session, or signed in over 90 days ago → `auth`):
- `sync {rev?}` → `{unchanged:true, rev}` or `{state}`
- `saveGroup {group:{id,name,currency,memberIds}, baseVersion, opId}` → `{state}`
- `archiveGroup {id, archived, baseVersion, opId}` → `{state}`
- `saveExpense {expense:{id,groupId,type,description,amount,currency,date,payers,splitType,splitInput,note}, baseVersion, opId, owedSeen?}` → `{state}`. For a new settlement, `owedSeen` is the debt the phone was showing from that payer to that person; if it's no longer that, → `changed`
- `deleteExpense {id, deleted, baseVersion, opId}` → `{state}` (deleted:false restores)
- `history {id}` → `{items:[{at, by, action, record}]}` newest first, members only
- `logout {}` → `{}` revokes this session

Owner only (else `forbidden`):
- `addPerson {id, name, opId}` → `{code, state}`
- `reissue {id}` → `{code, state}`: new code, PIN cleared, all that person's sessions revoked
- `setActive {id, active}` → `{state}`; the owner can't be deactivated

`state = {rev, me:personId, debts:'simplified', people:[{id,name,role,active,joined}], groups:[...], expenses:[...]}`. Groups and expenses only for groups you're in, deleted expenses included, `opId` left out. Everyone in the app sees everyone's name. `joined` = has set a PIN.

## Write semantics
- Create: `baseVersion:0`, id must not exist. Update: `baseVersion` must equal the stored version, else `conflict`.
- If the stored record's `opId` equals the request's, it was already applied: return success without writing again. Scoped to the same record.
- `rev` is a counter in script properties, bumped on every write including a replayed one.
- `addPerson` replayed with the same opId: issue a fresh code for the same person (the first was never seen), only while they have no PIN.

## Validation (server; phone mirrors it)
- name 1..40, group name 1..60, description 1..120, note 0..500, trimmed, control characters stripped
- currency in `Core.CURRENCIES`; in stage 1 an expense's currency must equal its group's; a group's currency is fixed once it has any expense
- amount 1..Core.MAX_AMOUNT; payers non-negative integers summing to amount; payers and splitInput keys all current members, or people already on that same record
- date a real calendar date, 2000-01-01..one year ahead
- creator must be a member of the group; memberIds unique, existing, active on add, 1..50. Creating or editing an archived group's expenses → `invalid`
- a member can be removed only if no debt in that group involves them. `Core.debts` is the fewest payments that clear everyone, so that means a zero balance
- a settlement may involve anyone who appears on a bill in that group, so people who have left can still clear old debts
- an expense can't move group or change type
- request body over 100 KB → `invalid`

## Version 2 (`state.api: 2`): converting and categories
Phones hide these when the backend doesn't send `api: 2`, and the backend keeps working for phones that don't send the new fields.
- Group `convert: null | {to, rate}`. `rate` is a decimal string: 1 `to` = `rate` of the group's currency. It only changes what is shown; debts and balances stay in the group's currency. Left out of `saveGroup` → unchanged. Any member can set it.
- Expense `category`: one of `Core.CATEGORIES`, or '' (the phone then guesses from the name). Left out → unchanged.
- Expense `orig: null | {currency, amount, rate}`: what was really paid when that was in another currency, with the rate used. Must agree with `amount` at that rate, in one direction or the other, to the cent. `amount` stays the real record. Left out → kept if `amount` is unchanged, else dropped.
- `rates {}` → `{rates: {MYR: 3.2, ...}}`, how much S$1 buys, from GOOGLEFINANCE formulas on the Rates tab. Currencies Google can't price are missing.
- Converted amounts are rounded half up, one payment at a time. A converted headline is the sum of the rows under it.
