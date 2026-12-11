// Общий расчёт остатка для CRM, тренерки и бота. Бот получает копию этого файла
// при подготовке GAS, поэтому для списания не требуется отдельный запрос.
var RC_LESSON_BALANCE = (function () {
  const strictFrom = '2026-11-09';
  const standard = ['Индив. офлайн', 'Индив. онлайн', 'Групп. офлайн', 'Групп. онлайн'];

  function lessonCategory(type, format) {
    if (format !== 'online' && format !== 'offline') return '';
    return (type === 'group' ? 'Групп. ' : 'Индив. ') + (format === 'online' ? 'онлайн' : 'офлайн');
  }

  function localBoundary(date, end) {
    const d = new Date(date);
    if (end) d.setHours(23, 59, 59, 999);
    else d.setHours(0, 0, 0, 0);
    return d;
  }

  function fromEntries(entries) {
    return entries.slice().sort().map(entry => {
      const [date, cat = ''] = String(entry).split('|');
      return { date, cat };
    });
  }

  function spreadDebt(byCat, live, unpaid) {
    for (const { cat, strict } of unpaid) {
      let c = cat && byCat[cat] > 0 ? cat : '';
      if (!c && !strict) {
        const first = live.find(p => p.cap > 0 && byCat[p.cat] > 0);
        c = first ? first.cat : '';
        if (!c) c = Object.keys(byCat).find(k => byCat[k] > 0) || '';
      }
      if (!c) c = cat || 'Другое';
      byCat[c] = (byCat[c] || 0) - 1;
      const first = live.find(p => p.cat === c && p.cap > 0);
      if (first) first.cap--;
    }
  }

  // Границы дня передаёт потребитель: браузер сохраняет прежний локальный
  // календарь, бот — московский. Занятия с одинаковой датой сохраняют порядок.
  function calculate({ packs, lessons, override, now, sharedEmail, dayBoundary = localBoundary, noonSuffix = '' }) {
    const orderedPacks = packs.map(p => ({
      d: dayBoundary(p.d, false), exp: dayBoundary(p.exp, true), cat: p.cat, cap: p.n,
    })).sort((a, b) => a.d - b.d);
    const orderedLessons = lessons.map(l => ({
      ...l, at: new Date(l.date + 'T12:00:00' + noonSuffix),
    })).sort((a, b) => a.at - b.at);
    const unpaid = [];
    for (const { date, cat, at } of orderedLessons) {
      const strict = !!cat && date >= strictFrom;
      let chosen = null;
      for (const p of orderedPacks) {
        if (!(p.cap > 0 && p.d <= at)) continue;
        if (strict && p.cat !== cat && standard.includes(p.cat)) continue;
        if (!chosen) chosen = p; // оплаченный остаток закончившегося пакета
        if (at <= p.exp) { chosen = p; break; }
      }
      if (chosen) chosen.cap--;
      else unpaid.push({ cat, strict });
    }

    const live = orderedPacks.filter(p => p.exp >= now);
    const byCat = {};
    for (const p of live) byCat[p.cat] = (byCat[p.cat] || 0) + p.cap;
    for (const cat of Object.keys(override || {})) {
      const rule = override[cat];
      const date = rule.date ? new Date(rule.date) : null;
      let before = 0, after = 0;
      for (const p of live) {
        if (p.cat !== cat) continue;
        if (date && p.d > date) after += p.cap;
        else before += p.cap;
      }
      byCat[cat] = Math.max(0, before + rule.delta) + after;
    }
    let remaining = Object.values(byCat).reduce((sum, n) => sum + n, 0) - unpaid.length;
    if (sharedEmail) remaining = Math.max(0, remaining);
    spreadDebt(byCat, live, unpaid);
    let nextExpiry = null;
    for (const p of live) {
      if (p.cap > 0 && (!nextExpiry || p.exp < nextExpiry)) nextExpiry = p.exp;
    }
    return { remaining, byCat, nextExpiry };
  }

  return { lessonCategory, fromEntries, calculate };
})();
