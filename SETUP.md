# Getting OweHowMuch live

Do this on your Mac, once. Allow 15 minutes.

## 1. The Sheet and its script
1. Make a new Google Sheet called `OweHowMuch`. Don't share it with anyone, ever: it holds your sign-in link.
2. Extensions → Apps Script. Rename the project `OweHowMuch`.
3. Replace everything in `Code.gs` with [backend/Code.gs](backend/Code.gs).
4. + next to Files → Script → name it `Core`. Paste in [backend/Core.gs](backend/Core.gs).
5. Project Settings (the cog) → tick **Show "appsscript.json" manifest file in editor**. Back in the editor, replace its contents with [backend/appsscript.json](backend/appsscript.json).
6. Save. Choose `setup` in the function menu and press Run.
7. Google asks for permission and warns the app isn't verified. That's because you wrote it: Advanced → Go to OweHowMuch → Allow. It asks for Sheets (the data), Drive (nightly backups, receipts later) and running on a timer (the nightly backup).

## 2. Deploy it
1. Deploy → New deployment → cog → Web app.
2. Execute as **Me**. Who has access: **Anyone**. Deploy.
3. Copy the Web app URL (it ends in `/exec`).
4. In the Sheet's **Start** tab, paste it into B3. B5 becomes your own invite link.

"Anyone" only means phones can reach the script. Without an invite link and PIN it gives nothing away.

## 3. Turn the site on
1. On GitHub, `keplrx/owehowmuch` → Settings.
2. If you don't have GitHub Pro: General → bottom → Change visibility → Public. With Pro (it's in the Student Pack) the code can stay private.
3. Pages → Deploy from a branch → `main`, folder `/docs` → Save. Wait a minute or two.

## 4. Check it before inviting anyone
1. Open the link from B5 on your phone and set your PIN. Add it to your home screen and open it from the icon.
2. Settings → Invite and manage people → add a test person. Open their link on another phone, ideally Android.
3. Make a group with both of you. Add a bill called `=1+1`. It should show as exactly that in the app and in the Expenses tab.
4. Refresh the other phone: the bill should be there. Settle it, then delete both.
5. In Apps Script, run `backup` once. A copy should appear in a Drive folder called `OweHowMuch backups`.

## Changing things later
- **App (`docs/`)**: run `npm run build`, then push to `main`. Phones download the update when they open and use it the time after. Skip the build and they won't notice the change.
- **Backend**: paste the new file in, save, then Deploy → Manage deployments → pencil → Version: New version → Deploy. Don't make a new deployment: that changes the address and breaks everyone's links.
- **`docs/core.js`** is used by both, so after changing it, update `Core` in Apps Script too.

## If something goes wrong
- **Locked out yourself**: run `resetOwner` in Apps Script. A new link appears on the Start tab.
- **A friend is locked out or lost their link**: People → New link.
- **Restoring a backup**: copy the rows back into the original Sheet. Don't swap in the backup copy: the secret that checks links and PINs lives with the original script.
- Never edit, sort or delete rows by hand. The app only reads the `json` column, so typing over the others changes nothing.
