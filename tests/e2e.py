"""Drives the real app against the real backend code running on mock Google services.
Run: python3 tests/e2e.py   (needs: pip install playwright). Screenshots go to $SHOTS if set."""
import json, os, subprocess, urllib.request
from playwright.sync_api import sync_playwright, expect
HERE = os.path.dirname(os.path.abspath(__file__)); PORT = os.environ.get('PORT', '8799'); SHOTS = os.environ.get('SHOTS')
srv = subprocess.Popen(['node', os.path.join(HERE, 'dev-server.js')], env={**os.environ, 'PORT': PORT}, stdout=subprocess.PIPE, text=True)
info = json.loads(srv.stdout.readline()); base = f'http://localhost:{PORT}'
def fault(kind, n=1): urllib.request.urlopen(urllib.request.Request(f'{base}/__test/{kind}?n={n}', method='POST', data=b''))
errors = []
def shot(p, n):
    if SHOTS: p.wait_for_timeout(150); p.screenshot(path=f'{SHOTS}/{n}.png')
def fits(p): assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'sideways scroll at ' + p.url
def join(p, link, pin):
    p.goto(link); p.get_by_label('6-digit PIN').fill(pin); p.get_by_role('button', name='Next').click()
    p.get_by_label('6-digit PIN').fill(pin); p.get_by_role('button', name='Set PIN').click()
try:
  with sync_playwright() as pw:
    b = pw.chromium.launch()
    def phone(kind, **kw):
        c = b.new_context(**{**pw.devices[kind], 'permissions': ['clipboard-read', 'clipboard-write'], 'timezone_id': 'Asia/Singapore', 'locale': 'en-SG', **kw}); c.set_default_timeout(8000)
        p = c.new_page(); p.on('pageerror', lambda e: errors.append(str(e))); p.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        return p
    ios, droid = phone('iPhone 15 Pro Max'), phone('Pixel 7')
    # another site on the same address keeps its data
    ios.goto(info['site']); ios.evaluate("localStorage.setItem('other.app','keep')")
    expect(ios.get_by_role('heading')).to_have_text('Owe how much?'); shot(ios, '01-no-invite')
    ios.get_by_label('Invite link').fill('nonsense'); ios.get_by_role('button', name='Continue').click(); expect(ios.get_by_role('alert')).to_be_visible()
    # owner joins; mismatched PIN first
    ios.goto(info['invite']); ios.get_by_label('6-digit PIN').fill('123456'); shot(ios, '02-pin'); ios.get_by_role('button', name='Next').click()
    ios.get_by_label('6-digit PIN').fill('123457'); ios.get_by_role('button', name='Set PIN').click(); expect(ios.get_by_role('alert')).to_contain_text('didn’t match')
    ios.get_by_label('6-digit PIN').fill('123456'); ios.get_by_role('button', name='Next').click(); ios.get_by_label('6-digit PIN').fill('123456'); ios.get_by_role('button', name='Set PIN').click()
    expect(ios.get_by_role('heading')).to_have_text('Keep it one tap away'); assert '#i=DEV.' in ios.url; assert ios.locator('#manifest').count() == 0; shot(ios, '03-install-ios')
    ios.get_by_role('button', name='Carry on here').click(); expect(ios.get_by_role('heading', level=1)).to_have_text('You’re all square.'); shot(ios, '04-home-empty')
    # invite two friends
    ios.get_by_label('Settings').click(); ios.get_by_role('button', name='Invite and manage').click()
    links = {}
    for n in ['Wei Ling', 'Farid']:
        ios.get_by_label('Add someone').fill(n); ios.get_by_role('button', name='Make invite link').click(); expect(ios.locator('li', has_text=n).get_by_role('button', name='Send link')).to_be_visible()
        ios.evaluate("navigator.share = d => { window.__s = d.text; return Promise.resolve() }; 1"); ios.locator('li', has_text=n).get_by_role('button', name='Send link').click()
        links[n] = ios.evaluate('window.__s').split('pass it on: ')[1]
    shot(ios, '05-people'); fits(ios)
    # group
    ios.goto(info['site'] + '#/group-new'); ios.get_by_label('Name').fill('JB weekend'); ios.get_by_label('Wei Ling').check(); ios.get_by_label('Farid').check(); shot(ios, '06-group-form'); fits(ios)
    ios.get_by_role('button', name='Make group').click(); expect(ios.locator('.title')).to_have_text('JB weekend')
    # bill: reply lost after it was saved -> retry must not double it
    ios.get_by_role('button', name='Add a bill').click(); ios.get_by_label('How much?').fill('100'); ios.get_by_label('What for?').fill('=HYPERLINK("x") <b>Zi char</b>')
    expect(ios.locator('.got').first).to_contain_text('S$33.3'); shot(ios, '07-bill'); fits(ios)
    def lose(route): route.fetch(); route.abort()  # Google saves it, the phone never hears back
    ios.route('**/exec', lose, times=1); ios.get_by_role('button', name='Add bill').click(); expect(ios.get_by_role('alert')).to_be_visible(); shot(ios, '08-dropped')
    ios.get_by_role('button', name='Add bill').click(); expect(ios.locator('.title')).to_have_text('JB weekend'); expect(ios.locator('a.row')).to_have_count(1)
    expect(ios.locator('a.row')).to_contain_text('<b>Zi char</b>')
    # Android friend joins and sees it
    join(droid, links['Wei Ling'], '222222'); expect(droid.get_by_role('heading')).to_have_text('Keep it one tap away'); shot(droid, '09-install-android')
    droid.get_by_role('button', name='Carry on here').click() if droid.get_by_role('button', name='Carry on here').count() else droid.get_by_role('button', name='Not now').click()
    expect(droid.get_by_role('heading', level=1)).to_contain_text('You owe S$33.3'); shot(droid, '10-home-android'); fits(droid)
    assert droid.get_by_label('Settings').count(); droid.goto(info['site'] + '#/people'); expect(droid.get_by_role('heading', level=1)).to_contain_text('You owe')
    # unequal bill by friend, server error first, Back keeps the draft
    droid.get_by_role('button', name='Add a bill').click(); droid.get_by_label('How much?').fill('45.50'); droid.get_by_label('What for?').fill('Cab to Woodlands')
    droid.go_back(); droid.get_by_role('button', name='Add a bill').click(); expect(droid.get_by_label('How much?')).to_have_value('45.50')
    droid.get_by_role('radio', name='Amounts').check(); vals = droid.locator('.val'); vals.nth(0).fill('10'); vals.nth(1).fill('5.50'); vals.nth(2).fill('20'); expect(droid.locator('.left')).to_have_text('S$10.00 left to assign'); shot(droid, '11-amounts')
    droid.get_by_role('button', name='Add bill').click(); expect(droid.get_by_role('alert')).to_contain_text('don’t add up')
    vals.nth(2).fill('30'); fault('fail'); droid.get_by_role('button', name='Add bill').click(); expect(droid.get_by_role('alert')).to_be_visible(); droid.get_by_role('button', name='Add bill').click()
    expect(droid.locator('a.row')).to_have_count(2); shot(droid, '12-group-android'); fits(droid)
    # switching split type keeps an uneven split, and going back restores exactly what was typed
    droid.get_by_role('button', name='Add a bill').click(); droid.get_by_label('How much?').fill('45.50'); v = droid.locator('.val'); T = lambda n: droid.get_by_role('radio', name=n).check(); V = lambda: [x.input_value() for x in v.all()]
    T('Amounts'); v.nth(0).fill('10'); v.nth(1).fill('5.50'); v.nth(2).fill('30'); T('Percent'); assert V() == ['21.98', '12.09', '65.93'], V(); expect(droid.locator('.left')).to_have_text(''); T('Shares'); assert V() == ['20', '11', '60'], V()
    T('Equally'); T('Amounts'); assert V() == ['10', '5.50', '30'], V(); T('Shares'); v.nth(0).fill('60'); T('Amounts'); assert V()[1] == '3.82' and V()[0] == V()[2], V(); droid.get_by_label('How much?').fill('131'); assert V() == ['60.00', '11.00', '60.00'], V(); shot(droid, '11b-switched')
    droid.get_by_label('How much?').fill(''); droid.go_back()
    # percent and shares forms fit and add up
    droid.get_by_role('button', name='Add a bill').click(); droid.get_by_label('How much?').fill('0.10'); droid.get_by_role('radio', name='Equally').check(); droid.get_by_role('checkbox').nth(0).uncheck(); droid.get_by_role('checkbox').nth(0).check(); droid.get_by_role('radio', name='Percent').check(); expect(droid.locator('.left')).to_have_text(''); fits(droid); droid.get_by_role('radio', name='Shares').check(); expect(droid.locator('.val').first).to_have_value('1'); fits(droid); droid.go_back()
    # settle up; other phone gets it
    ios.get_by_label('Refresh').click(); expect(ios.locator('a.row')).to_have_count(2)
    ios.get_by_role('button', name='Settle up: Farid owes you').click(); shot(ios, '13-settle'); ios.get_by_role('button', name='Record payment').click(); expect(ios.locator('a.row')).to_have_count(3); expect(ios.get_by_text('Farid owes you')).to_have_count(0); shot(ios, '14-group-ios'); fits(ios)
    # both edit the same bill -> conflict, not overwrite
    droid.get_by_label('Refresh').click(); expect(droid.locator('a.row')).to_have_count(3)
    for p in (ios, droid): p.locator('a.row', has_text='Cab').click(); p.get_by_label('Edit').click(); expect(p.get_by_label('What for?')).to_have_value('Cab to Woodlands')
    ios.get_by_label('What for?').fill('Cab home'); ios.get_by_role('button', name='Save changes').click(); expect(ios.get_by_role('heading', level=1)).to_contain_text('Cab home')
    droid.get_by_label('What for?').fill('Taxi'); droid.get_by_role('button', name='Save changes').click(); expect(droid.get_by_role('alert')).to_contain_text('changed this'); shot(droid, '15-conflict')
    droid.get_by_role('button', name='Load their version').click(); expect(droid.get_by_label('What for?')).to_have_value('Cab home')
    # activity: others' changes are flagged until read, your own never are
    droid.goto(info['site'] + '#/'); expect(droid.get_by_text(' new', exact=False).first).to_be_visible(); shot(droid, '21-home-new'); droid.locator('a.row').first.click(); droid.get_by_role('link', name='Activity').click()
    expect(droid.get_by_text('Nash updated Cab home')).to_be_visible(); expect(droid.get_by_text('Nash recorded Farid paying Nash')).to_be_visible(); expect(droid.locator('li', has_text='You added Cab home').locator('.new')).to_have_count(0); expect(droid.locator('li', has_text='Nash updated Cab home').locator('.new')).to_have_count(1); shot(droid, '22-activity'); fits(droid)
    droid.get_by_label('Back').click(); expect(droid.get_by_role('link', name='Activity')).to_be_visible(); expect(droid.locator('.new')).to_have_count(0)
    # share: text to copy, picture to send
    droid.get_by_role('link', name='Share').click(); expect(droid.get_by_role('button', name='Copy as text')).to_be_visible(); expect(droid.locator('img.pic')).to_have_attribute('src', __import__('re').compile('^data:image/png')); fits(droid); shot(droid, '23-share')
    droid.get_by_role('button', name='Copy as text').click(); t = droid.evaluate('navigator.clipboard.readText()'); assert t.startswith('JB weekend: who pays who') and __import__('re').search(r'Farid → Wei Ling: S\$2\.1[5-8]', t) and 'You' not in t, t
    droid.evaluate("navigator.canShare = () => true; navigator.share = d => { window.__f = d.files[0]; return Promise.resolve() }; 1"); droid.evaluate("dispatchEvent(new HashChangeEvent('hashchange'))"); expect(droid.get_by_role('button', name='Share picture')).to_be_enabled(); droid.get_by_role('button', name='Share picture').click(); assert droid.evaluate('window.__f.type + (window.__f.size > 5000)') == 'image/pngtrue'
    if SHOTS: import base64; open(f'{SHOTS}/share.png', 'wb').write(base64.b64decode(droid.locator('img.pic').get_attribute('src').split(',')[1]))
    droid.get_by_label('Back').click()
    # history, delete, restore
    expect(ios.get_by_text('Added by Wei Ling,')).to_be_visible(); expect(ios.get_by_text('Last updated by you,')).to_be_visible(); ios.get_by_role('button', name='See what changed').click(); expect(ios.get_by_text('Wei Ling added this')).to_be_visible(); expect(ios.get_by_text('Name: Cab to Woodlands → Cab home')).to_be_visible(); ios.get_by_text('History').scroll_into_view_if_needed(); shot(ios, '16-bill'); fits(ios)
    ios.get_by_role('button', name='Delete this').click(); expect(ios.locator('a.row')).to_have_count(2); ios.get_by_role('button', name='Show deleted').click(); ios.locator('.gone a').click(); ios.get_by_role('button', name='Restore this').click(); expect(ios.locator('a.row')).to_have_count(3)
    # survives closing, and opens offline from the saved copy
    droid.goto(info['site']); droid.evaluate('navigator.serviceWorker.ready.then(()=>1)'); droid.wait_for_timeout(500); droid.reload(); droid.context.set_offline(True); droid.reload(); expect(droid.get_by_role('heading', level=1)).to_contain_text('You'); expect(droid.get_by_text('You’re offline')).to_be_visible(); droid.context.set_offline(False)
    # wrong PIN on another phone, then right one
    p2 = phone('Pixel 7', color_scheme='dark'); p2.goto(links['Wei Ling']); p2.get_by_label('6-digit PIN').fill('000000'); p2.get_by_role('button', name='Open').click(); expect(p2.get_by_role('alert')).to_contain_text('4 tries left')
    p2.get_by_label('6-digit PIN').fill('222222'); p2.get_by_role('button', name='Open').click(); p2.get_by_role('heading', name='Keep it one tap away').wait_for(); p2.goto(info['site'] + '#/'); p2.get_by_role('heading', name='Groups').wait_for(); shot(p2, '17-dark-home'); p2.locator('a.row').first.click(); shot(p2, '18-dark-group'); p2.get_by_role('button', name='Add a bill').click(); shot(p2, '19-dark-bill')
    # paused friend is signed out
    ios.goto(info['site'] + '#/people'); ios.locator('li', has_text='Wei Ling').get_by_role('button', name='Pause').click(); expect(ios.get_by_text('Paused')).to_be_visible()
    droid.reload(); expect(droid.get_by_role('heading')).to_have_text('Owe how much?')
    # ---- found by the independent review ----
    # a lost reply, then the details are changed before resending: one bill, with the new details
    w = phone('Pixel 7'); r = phone('iPhone 15 Pro Max'); names = {'Ana': w, 'Ben': r}; ios.get_by_role('button', name='Let back in').click(); expect(ios.get_by_text('Paused')).to_have_count(0)
    for n, p in names.items():
        ios.get_by_label('Add someone').fill(n); ios.get_by_role('button', name='Make invite link').click(); ios.evaluate("navigator.share = d => { window.__s = d.text; return Promise.resolve() }; 1"); ios.locator('li', has_text=n).get_by_role('button', name='Send link').click()
        links[n] = ios.evaluate('window.__s').split('pass it on: ')[1]; join(p, links[n], '444444'); p.get_by_role('heading', name='Keep it one tap away').wait_for(); p.goto(info['site'] + '#/')
    w.get_by_label('Refresh').click(); w.get_by_role('button', name='New group').click(); w.get_by_label('Name').fill('Lunch'); w.get_by_label('Ben').check(); w.route('**/exec', lose, times=1); w.get_by_role('button', name='Make group').click(); expect(w.get_by_role('alert')).to_be_visible()
    w.get_by_label('Name').fill('Lunch crew'); w.get_by_role('button', name='Make group').click(); expect(w.locator('.title')).to_have_text('Lunch crew')
    def add(p, amt, what): p.get_by_role('button', name='Add a bill').click(); p.get_by_label('How much?').fill(amt); p.get_by_label('What for?').fill(what)
    add(w, '100', 'Lunch'); w.route('**/exec', lose, times=1); w.get_by_role('button', name='Add bill').click(); expect(w.get_by_role('alert')).to_be_visible(); w.wait_for_timeout(300)
    w.get_by_label('How much?').fill('90'); w.get_by_role('button', name='Add bill').click(); expect(w.locator('a.row')).to_have_count(1); expect(w.locator('a.row')).to_contain_text('You paid S$90.00')
    # lost settle reply, then a new debt: a fresh payment, not a replay of the old one
    w.get_by_role('button', name='Settle up').click(); w.route('**/exec', lose, times=1); w.get_by_role('button', name='Record payment').click(); expect(w.get_by_role('alert')).to_be_visible(); w.get_by_label('Back').click(); w.get_by_label('Refresh').click(); expect(w.get_by_role('heading', level=1)).to_have_text('You’re all square.')
    add(w, '200', 'Dinner'); w.get_by_role('button', name='Add bill').click(); expect(w.get_by_text('Ben owes you')).to_be_visible(); w.get_by_role('button', name='Settle up').click(); expect(w.get_by_label('Ben paid you')).to_have_value('100.00'); w.get_by_label('Back').click()
    # the offered amount follows the debt
    add(w, '20', 'Kopi'); w.get_by_role('button', name='Add bill').click(); expect(w.locator('a.row')).to_have_count(4); w.get_by_role('button', name='Settle up').click(); expect(w.get_by_label('Ben paid you')).to_have_value('110.00')
    # both record the same payment: second one is stopped
    r.get_by_label('Refresh').click(); r.locator('a.row').click(); r.get_by_role('button', name='Settle up').click(); expect(r.get_by_label('You paid Ana')).to_have_value('110.00')
    w.get_by_role('button', name='Record payment').click(); expect(w.locator('.title')).to_have_text('Lunch crew')
    r.get_by_role('button', name='Record payment').click(); expect(r.get_by_role('heading', level=1)).to_have_text('You’re all square.'); expect(r.locator('a.row')).to_have_count(5)
    # two tabs, two people: neither sees the other's data
    t2 = r.context.new_page(); t2.goto(links['Ana']); t2.get_by_label('6-digit PIN').fill('444444'); t2.get_by_role('button', name='Open').click(); t2.get_by_role('heading', name='Keep it one tap away').wait_for(); r.wait_for_timeout(600)
    r.goto(info['site'] + '#/settings'); expect(r.get_by_text('Signed in as Ana.')).to_be_visible(); t2.close()
    # new link while the old sign-in is still on the phone
    ios.on('dialog', lambda d: d.accept()); ios.locator('li', has_text='Ana').get_by_role('button', name='New link').click(); ios.wait_for_timeout(500); ios.evaluate("navigator.share = d => { window.__s = d.text; return Promise.resolve() }; 1"); ios.locator('li', has_text='Ana').get_by_role('button', name='Send link').click(); fresh = ios.evaluate('window.__s').split('pass it on: ')[1]
    w.goto('about:blank'); w.goto(fresh); w.wait_for_timeout(1200); expect(w.get_by_role('heading')).to_have_text('Hi Ana'); w.get_by_label('6-digit PIN').fill('555555'); w.get_by_role('button', name='Next').click(); w.get_by_label('6-digit PIN').fill('555555'); w.get_by_role('button', name='Set PIN').click(); w.get_by_role('heading', name='Keep it one tap away').wait_for()
    # iPhone icon that still holds the old link opens on the saved sign-in
    c = w.context.storage_state(); i2 = phone('iPhone 15 Pro Max', storage_state=c); i2.add_init_script("Object.defineProperty(navigator,'standalone',{value:true})"); i2.goto(links['Ana']); expect(i2.get_by_role('heading', name='Groups')).to_be_visible()
    # small old phone, biggest text people are likely to use
    s = phone('Pixel 7', viewport={'width': 320, 'height': 640}); join(s, links['Farid'], '333333'); s.get_by_role('heading', name='Keep it one tap away').wait_for()
    for r in ['/', '/add', '/settings', '/group-new']: s.goto(info['site'] + '#' + r); s.wait_for_timeout(200); fits(s)
    shot(s, '20-small')
    # security: a bill name with code in it is only text; the PIN is never kept on the phone; signing out clears it; no running inside another page
    x = phone('Pixel 7', storage_state=ios.context.storage_state()); x.goto(info['site'] + '#/add'); x.wait_for_timeout(500)
    if x.locator('a.row, button.row').count(): x.locator('a.row, button.row').first.click()
    evil = '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>'
    x.get_by_label('What for?').fill(evil); x.get_by_label('How much?').fill('10'); x.get_by_role('button', name='Add bill').click(); expect(x.get_by_text('<img src=x').first).to_be_visible()
    assert x.evaluate('window.pwned === undefined && !document.querySelector("#app img, #app script")')
    kept = x.evaluate("JSON.stringify(Object.entries(localStorage).concat(Object.entries(sessionStorage))) + document.cookie"); assert '123456' not in kept, 'PIN kept on the phone'
    f = phone('Pixel 7', storage_state=ios.context.storage_state()); f.route('**/framed.html', lambda r: r.fulfill(content_type='text/html', body='<iframe src="' + info['site'] + '"></iframe>')); f.goto(base + '/framed.html')
    expect(f.frame_locator('iframe').get_by_text('Open OweHowMuch in its own tab.')).to_be_visible(); assert f.frame_locator('iframe').locator('a, button').count() == 0
    x.on('dialog', lambda d: d.accept()); x.goto(info['site'] + '#/settings'); x.get_by_role('button', name='Sign out').click(); expect(x.get_by_text('You’re signed out.')).to_be_visible()
    assert x.evaluate("Object.keys(localStorage).filter(k => k.startsWith('ohm.'))") == []
    assert ios.evaluate("localStorage.getItem('other.app')") == 'keep'; assert not errors, errors
    print('E2E PASS')
finally: srv.kill()
