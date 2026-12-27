# OweHowMuch

Split bills with friends: who paid, who owes, settle up. A web app for iPhone and Android, with a private Google Sheet as its database. Free to run.

- `docs/` the phone app, served by GitHub Pages
- `backend/` the Apps Script that lives inside the Sheet
- `tests/` runs everything on your own machine against a stand-in for Google
- [SETUP.md](SETUP.md) getting it live, step by step
- [STACK.md](STACK.md) how it all fits together, and what's still to come
- [SPEC.md](SPEC.md) the contract between app and backend

Try it locally: `node tests/dev-server.js`, then open the invite link it prints.
Test it: `npm test`, then `python3 tests/e2e.py` (needs `pip install playwright`).
