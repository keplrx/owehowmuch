# Independent review: converting, categories, spending

**All ten were fixed after this report was written**, with tests for 1 to 6. Line numbers are from before the fixes.

Tested the staged changes by running the real backend on the Google mock, and the real phone app in Chromium (390px and 320px wide). `npm test` (62) and `tests/e2e.py` pass. Nothing was run on real Google, a real iPhone or a real Android phone. Everything below was reproduced.

## High

**1. Changing a group's currency keeps the old rate, so converted amounts are wrong.** `backend/Code.gs:436, 441`
- Steps: MYR group with no bills, convert to SGD at 3.2. Edit group, change currency to USD, save. Add a US$100 bill split two ways.
- Expected: the rate is cleared, as 3.2 was ringgit per S$1.
- Actual: still converts at "S$1 = US$3.20", so US$50.00 shows as S$15.63. New bills "paid in SGD" would be saved using it. Only happens before the first bill, as the currency is fixed after that. Old phones trigger it too, because the server keeps the old value.

**2. "Use Google's rate" can save a different rate from the one on screen.** `docs/app.js:332-336`
- Steps: tap Use Google's rate, go Back before it answers, open Convert again, type 3.5, wait for the answer, tap Save rate.
- Expected: 3.5 is saved.
- Actual: the box and example still show 3.5, but 3.199 is saved for the whole group. The late answer changes the shared draft and only redraws the old, removed form.

**3. The bill form breaks if converting is stopped while a draft is in the other currency.** `docs/app.js:495, 518`
- Steps: MYR group converting to SGD. Add a bill, choose SGD, type 5.90, go Back. Stop converting (or a friend does, and you refresh). Open Add a bill.
- Expected: a working form.
- Actual: "Cannot read properties of null (reading 'to')". No amount box and nobody to split with, every time, until the app is reloaded. Editing an existing bill breaks the same way.

## Medium

**4. A draft in the other currency can't be saved after the rate or target currency changes.** `docs/app.js:495, 511-515`
- Steps: as 3, but change the rate to 3.3 instead of stopping.
- Expected: RM19.47.
- Actual: shows "= RM18.88 at S$1 = RM3.30", and saving fails with "The two amounts don't match at that rate." Retyping the amount fixes it. If the target becomes USD, the S$5.90 is relabelled US$5.90, still "= RM18.88". The server refuses both, so no wrong money is stored.

**5. Payments are recorded as paid in the other currency when nobody said so.** `docs/app.js:586, 596`
- Steps: record a RM100 payment. Later set a rate. Edit that payment's note only.
- Expected: still just RM100.
- Actual: the bill now says "Paid as S$31.25 at S$1 = RM3.20". Every new payment in a converting group gets this too, and the form has no way to say it was paid in ringgit. SPEC says `orig` is what was really paid. The debt itself stays right.

**6. Flipping MYR/SGD and back can change exact split amounts.** `docs/app.js:504-508`
- Steps: RM1,500, Amounts 411.17 / 323.46 / 765.37. Look at Percent, tap SGD, tap MYR, go back to Amounts, save.
- Expected: the typed amounts, as happens without the flip.
- Actual: 411.15 / 323.40 / 765.45 is shown and saved, with no warning. The total is right. The flip makes the rounded percentages the new source even though the total came back the same.

## Low

**7. Unchanged category shows as a change.** `docs/app.js:447`
- Steps: take a bill with no saved category (every bill from before this version), edit only its note, tap See what changed.
- Actual: "Category: Food and drink → Food and drink".

**8. False "Someone changed this" for one person, and an out-of-date rate in the box.** `docs/app.js:309`
- Steps: open Change rate, go Back, rename the group, open Change rate, type 3.4, save.
- Actual: refused as someone else's change, and the typed rate is lost on loading "their" version. Likewise, if a friend moves the rate to 3.5 after you backed out, the box still offers 3.2. The server's version check stops an overwrite.

**9. Very small and very large conversions mislead.** `docs/app.js:302, 392, 512-515`
- A RM0.01 debt shares as "S$0.00", with no ringgit amount in the text.
- MYR to IDR at 0.00025: a RM30,000,000 debt is too big to convert. Its row falls back to ringgit, but the headline says "You're owed RM30,000,100.00. That's Rp400,000", counting only the other row. The bill form says "= Rp0".

**10. Numbers cut or broken at 320px.** `docs/app.css:73-74, 101`
- The rate box shows "0.000079" for 0.00007905, a normal SGD to IDR rate.
- Spending total Rp61,728,394 wraps in the middle of the number, as does the S$ figure beside it.

## Held up
- Rounding: 125,000 random conversions across all currency pairs and rates. No wrong cents, and the server's match rule accepted every bill amount the phone would work out. Too-big results come back as nothing, not a wrong number.
- Headline and rows: over 5,000 random groups, a person is never on both sides, and the rows always add up to the balance.
- Editing a bill with `orig` after the rate or target changed or was removed keeps its own rate. Several-payer bills keep payers, amount and `orig`. Delete and restore keep `orig` and category.
- MYR/SGD flipped three times in each split type: stable, and saved correctly, apart from 6. IDR groups work.
- Old phone, new backend: keeps `orig`, category and rate; drops `orig` only when the amount changes. New phone, old backend: Convert and Category are hidden; bills, spending and settling work.
- Two people editing the rate: the second is stopped, sees the first's rate, then can save.
- Someone outside the group can't save to it, see it or read its history. `rates` needs a sign-in.
- Server refuses bad rates, currencies, categories and mismatched `orig`, and drops extra fields.
- Archived groups: bills are locked and Convert is hidden. The server still accepts a rate change from a member, which only changes what's shown.
- No sideways scrolling at 320px on group, rate, spending, share, bill, add, edit group or settle, with long names and large amounts.
