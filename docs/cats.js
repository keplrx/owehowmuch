/* Categories: a guess from the bill's name, and totals for the spending page. The list itself is in core.js, as the server checks it. */
var Cats = (function () {
  'use strict';
  var WORDS = { // first match wins, so the more particular words come first
    groceries: 'grocer|supermarket|ntuc|fairprice|cold storage|sheng siong|giant|lotus|wet market',
    transport: 'grab|gojek|tada|ryde|taxi|cab|uber|bus|mrt|train|flight|airasia|scoot|ferry|petrol|parking|toll|car ?park|ez-?link|bluesg|ktm',
    stay: 'hotel|airbnb|hostel|resort|villa|agoda|booking\\.com|room night',
    health: 'spa|massage|clinic|pharmacy|guardian|watsons|doctor|haircut|salon|facial|manicure|gym',
    fun: 'escape|movie|cinema|ktv|karaoke|bowling|arcade|museum|ticket|concert|theme park|zoo|game|party|club|dive|snorkel|tour',
    home: 'rent|utilit|electric|water bill|wifi|internet|netflix|spotify|phone bill|cleaner|sp group|sp bill',
    shopping: 'shopping|uniqlo|shopee|lazada|ikea|decathlon|don don|donki|gift|present|clothes|shoes|souvenir',
    food: 'food|dinner|lunch|breakfast|brunch|supper|makan|kopi|coffee|cafe|café|tea|bbt|bubble|drinks?|beer|bar|restaurant|hawker|hotpot|bbq|sushi|ramen|pizza|burger|mcd|kfc|chicken|rice|noodle|mee|prata|satay|cake|dessert|ice cream|bakery|zi ?char|steamboat|dim sum|snacks?'
  };
  var tests = Object.keys(WORDS).map(function (c) { return [c, new RegExp('(^|[^a-zà-ÿ])(' + WORDS[c] + ')s?(?![a-zà-ÿ])', 'i')]; });
  function guess(text) { for (var i = 0; i < tests.length; i++) if (tests[i][1].test(text || '')) return tests[i][0]; return 'other'; }
  function of(e) { return e.category || guess(e.description); } // bills from before categories have none saved
  /* -> [{cat, amount, bills}], biggest first. who: count only that person's share. Payments aren't spending. */
  function totals(expenses, who) {
    var by = {};
    expenses.forEach(function (e) {
      var v = e.deleted || e.type === 'settlement' ? 0 : who ? e.shares[who] || 0 : e.amount;
      if (!v) return;
      var c = of(e), t = by[c] || (by[c] = { cat: c, amount: 0, bills: [] });
      t.amount += v; t.bills.push(e);
    });
    return Object.keys(by).map(function (c) { return by[c]; }).sort(function (a, b) { return b.amount - a.amount || (a.cat < b.cat ? -1 : 1); });
  }
  return { guess: guess, of: of, totals: totals };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Cats;
