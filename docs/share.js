/* The version of a group's debts to send to a chat: plain text, and a picture drawn on the phone itself. */
var Share = (function () {
  'use strict';
  var W = 1080, PAD = 84;

  /* g: {title, when, debts:[{from, to, amount}]} with real names and formatted amounts */
  function text(g) {
    if (!g.debts.length) return g.title + ': all square, nobody owes anything.\nAs of ' + g.when;
    return g.title + ': who pays who\nAs of ' + g.when + (g.rate ? '\nAt ' + g.rate : '') + '\n\n' + g.debts.map(function (d) { return d.from + ' → ' + d.to + ': ' + d.amount; }).join('\n');
  }
  function fit(c, s, max) { // shorten with … if it's too wide; Array.from keeps emoji whole
    if (c.measureText(s).width <= max) return s;
    var ch = Array.from(s); while (ch.length && c.measureText(ch.join('') + '…').width > max) ch.pop();
    return ch.join('').trim() + '…';
  }
  function font(c, weight, size, display) { c.font = weight + ' ' + size + 'px ' + (display ? 'Bricolage, ' : '') + 'system-ui, -apple-system, Roboto, sans-serif'; }

  function picture(g) {
    return Promise.all([document.fonts.load('700 60px Bricolage'), document.fonts.load('600 40px Bricolage')]).catch(function () {}).then(function () {
      var people = [], by = {};
      g.debts.forEach(function (d) { if (!by[d.fromId]) people.push(by[d.fromId] = { name: d.from, pays: [] }); by[d.fromId].pays.push(d); });
      var H = 330 + (people.length ? people.reduce(function (t, p) { return t + 134 + p.pays.length * 66; }, 0) : 230) + 110;
      var el = document.createElement('canvas'), c = el.getContext('2d');
      el.width = W; el.height = H;
      c.fillStyle = '#0f5b46'; c.fillRect(0, 0, W, H);
      c.textBaseline = 'alphabetic';
      c.fillStyle = '#fff'; font(c, 700, 84, true); c.fillText(fit(c, g.title, W - PAD * 2), PAD, 168);
      c.fillStyle = '#d5eae2'; font(c, 400, 38); c.fillText((people.length ? 'Who pays who, as of ' : 'As of ') + g.when, PAD, 236);
      var y = 330;
      if (!people.length) { c.fillStyle = '#ffb9c9'; font(c, 700, 92, true); c.fillText('All square.', PAD, y + 110); y += 230; }
      people.forEach(function (p) {
        c.fillStyle = '#3d7b69'; c.fillRect(PAD, y - 24, W - PAD * 2, 3);
        c.fillStyle = '#fff'; font(c, 700, 58, true); c.fillText(fit(c, p.name, W - PAD * 2), PAD, y + 58);
        y += 58;
        p.pays.forEach(function (d) {
          y += 66;
          font(c, 700, 50, true); c.textAlign = 'right'; c.fillStyle = '#ffb9c9'; c.fillText(d.amount, W - PAD, y);
          var room = W - PAD * 2 - c.measureText(d.amount).width - 40;
          c.textAlign = 'left'; c.fillStyle = '#d5eae2'; font(c, 400, 44); c.fillText(fit(c, 'pays ' + d.to, room), PAD, y);
        });
        y += 76;
      });
      c.fillStyle = '#d5eae2'; font(c, 600, 36, true); c.fillText('OweHowMuch', PAD, H - 60);
      if (g.rate && people.length) { font(c, 400, 36); c.textAlign = 'right'; c.fillText(g.rate, W - PAD, H - 60); }
      return new Promise(function (ok) { el.toBlob(function (b) { ok({ url: el.toDataURL('image/png'), file: new File([b], 'owehowmuch.png', { type: 'image/png' }) }); }, 'image/png'); });
    });
  }
  return { text: text, picture: picture };
})();
