// Общие правила CRM и тренерки. Серверная сборка также использует расчёт остатка.
var RC_LESSON_BALANCE = (function () {
  // Дата занятия уже записана как календарный день по Москве.
  const debtFrom = '2026-10-01';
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

  // Три подтверждённых занятия двух карточек. В браузер не передаём
  // список исходных ID. Номера строк и карточек могут меняться.
  const carryLessons = {
    '2026-08-19': 0x61bc17be80226500n,
    '2026-09-21': 0xba84633878eaf39n,
    '2026-09-30': 0x634339a62bc9cdd4n
  };
  function carriesDebt(date, id) {
    if (!id || !Object.hasOwn(carryLessons, date)) return false;
    let hash = 14695981039346656037n;
    for (const c of id) hash = BigInt.asUintN(64, (hash ^ BigInt(c.charCodeAt(0))) * 1099511628211n);
    return hash === carryLessons[date];
  }

  function fromEntries(entries) {
    return entries.slice().sort().map(entry => {
      const [date, cat = '', id] = String(entry).split('|');
      return { date, cat, id };
    });
  }

  function validityMonths(lessons) {
    return lessons >= 10 ? 6 : lessons >= 4 ? 3 : 1;
  }

  function expiryDate(date, months) {
    if (!date) return null;
    const end = new Date(date);
    end.setMonth(end.getMonth() + months);
    return end;
  }

  // Списание вручную не затрагивает пакеты, купленные после правки.
  function adjustedParts(before, later, delta) {
    return Math.max(0, before + delta) + later;
  }

  function applyOverrides(purchased, byCat, later, override, onChange) {
    for (const cat in override) {
      const total = byCat[cat] || 0;
      const after = later[cat] || 0;
      const effective = adjustedParts(total - after, after, override[cat].delta);
      const change = effective - total;
      byCat[cat] = effective;
      purchased += change;
      if (onChange) onChange(cat, change);
    }
    return purchased;
  }

  function withoutPacks(purchased, expired, used) {
    return Math.max(0, purchased - Math.max(0, used - (expired || 0)));
  }

  function forEntries(packs, entries, override, now, sharedEmail) {
    const result = calculate({ packs, lessons: fromEntries(entries), override, now, sharedEmail });
    return { remainingRaw: result.remaining, remaining: result.remaining, available: Math.max(0, result.remaining),
      used: entries.length, byCat: result.byCat, nextExpiry: result.nextExpiry };
  }

  function spreadDebt(byCat, unpaid) {
    for (const cat of unpaid) byCat[cat] = (byCat[cat] || 0) - 1;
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
    const spent = {};
    const cutoff = new Date(debtFrom + 'T00:00:00' + noonSuffix);
    // Сентябрьские начисления могут покрыть старые занятия, октябрьские — нет.
    const credit = {};
    for (const [cat, rule] of Object.entries(override || {})) {
      if (rule.delta > 0 && rule.date && new Date(rule.date) < cutoff) credit[cat] = rule.delta;
    }
    for (const { date, cat, at, id } of orderedLessons) {
      const strict = !!cat && date >= strictFrom;
      const old = date < debtFrom;
      // Закрытый период остальных учеников не пересчитываем.
      const carry = old && carriesDebt(date, id);
      let chosen = null;
      for (const p of orderedPacks) {
        if (!(p.cap > 0 && p.d <= now)) continue;
        if (strict && p.cat !== cat && standard.includes(p.cat)) continue;
        if (p.d > at) {
          // Поздняя оплата подходит только для того же вида и формата.
          if ((!old || carry) && (!cat || p.cat !== cat)) continue;
          // Первая подходящая доплата закрывает старейший долг навсегда,
          // даже если к моменту просмотра срок пакета уже истёк.
          if (!chosen && (!old || p.d < cutoff || carry)) chosen = p;
          break;
        }
        if (!chosen) chosen = p;
        if (at <= p.exp) { chosen = p; break; }
      }
      if (chosen) chosen.cap--;
      else if (!old) unpaid.push(cat || 'Другое');
      else {
        const key = credit[cat] ? cat : !carry && Object.keys(credit).find(k => credit[k] > 0);
        if (key) {
          credit[key]--;
          spent[key] = (spent[key] || 0) + 1;
        }
      }
    }

    const live = orderedPacks.filter(p => p.d <= now && p.exp >= now);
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
      byCat[cat] = adjustedParts(before, after, rule.delta - (spent[cat] || 0));
    }
    let remaining = Object.values(byCat).reduce((sum, n) => sum + n, 0) - unpaid.length;
    if (sharedEmail) remaining = Math.max(0, remaining);
    spreadDebt(byCat, unpaid);
    let nextExpiry = null;
    for (const p of live) {
      if (p.cap > 0 && (!nextExpiry || p.exp < nextExpiry)) nextExpiry = p.exp;
    }
    return { remaining, byCat, nextExpiry };
  }

  const PRICE_CHANGE = new Date('2026-03-18');

  // Тарифы списком: одна цена может принадлежать ДВУМ тарифам (10000 = Групп.онлайн×10 и Индив.офлайн×4),
  // поэтому подбор идёт по паре цена+размер пакета из названия товара ("4 занятия - 1x10000")
  const TARIFFS_OLD = [
    {cat:'Групп. офлайн', lessons:1,  price:1500},
    {cat:'Групп. офлайн', lessons:4,  price:5500},
    {cat:'Групп. офлайн', lessons:10, price:12000},
    {cat:'Групп. онлайн', lessons:1,  price:1000},
    {cat:'Групп. онлайн', lessons:4,  price:3600},
    {cat:'Групп. онлайн', lessons:10, price:8000},
    {cat:'Индив. офлайн', lessons:1,  price:2500},
    {cat:'Индив. офлайн', lessons:4,  price:9000},
    {cat:'Индив. офлайн', lessons:10, price:21000},
    {cat:'Индив. онлайн', lessons:1,  price:1700},
    {cat:'Индив. онлайн', lessons:4,  price:6400},
    {cat:'Индив. онлайн', lessons:10, price:15000},
  ];
  const TARIFFS_NEW = [
    {cat:'Групп. офлайн', lessons:1,  price:1800},
    {cat:'Групп. офлайн', lessons:4,  price:6500},
    {cat:'Групп. офлайн', lessons:10, price:15500},
    {cat:'Групп. онлайн', lessons:1,  price:1200},
    {cat:'Групп. онлайн', lessons:4,  price:4400},
    {cat:'Групп. онлайн', lessons:10, price:10000},  // при цене без размера пакета — этот вариант (выше в списке)
    {cat:'Индив. офлайн', lessons:1,  price:2800},
    {cat:'Индив. офлайн', lessons:4,  price:10000},  // различается по "4 занятия" в названии
    {cat:'Индив. офлайн', lessons:10, price:23500},
    {cat:'Индив. онлайн', lessons:1,  price:2000},
    {cat:'Индив. онлайн', lessons:4,  price:7200},
    {cat:'Индив. онлайн', lessons:10, price:17000},
    {cat:'Гроссмейстер',  lessons:1,  price:6000},
  ];

  // Определяет тариф по СТРОКЕ товара (а не только по цене) — работает и для промо (цена 0), и для скидок.
  function identifyProduct(productStr, price, date) {
    const p = (productStr || '').toLowerCase();
    const isNew = date ? date >= PRICE_CHANGE : true;
    const tariffs = isNew ? TARIFFS_NEW : TARIFFS_OLD;

    // Кол-во пакетов и цена тарифа из строки "Nx<цена>" (напр. "1x1200")
    let qty = 1, catPrice = 0;
    const xm = p.match(/(\d+)\s*x\s*(\d+)/);
    if (xm) { qty = parseInt(xm[1]) || 1; catPrice = parseInt(xm[2]) || 0; }
    if (!catPrice) catPrice = Math.round(price) || 0;

    // Занятий в пакете из названия ("N занят...")
    let perPack = 0;
    const lm = p.match(/(\d+)\s*занят/);
    if (lm) perPack = parseInt(lm[1]);

    // Ключевые слова в названии — если есть, они главнее прайса
    const isGM = p.includes('гросс'), isIndiv = p.includes('индив'),
          isOnline = p.includes('онлайн'), isOffline = p.includes('офлайн'), isGroup = p.includes('групп');
    let cat = '';
    if (isGM)                      cat = 'Гроссмейстер';
    else if (isIndiv && isOffline) cat = 'Индив. офлайн';
    else if (isIndiv)              cat = 'Индив. онлайн';
    else if (isGroup && isOffline) cat = 'Групп. офлайн';
    else if (isGroup && isOnline)  cat = 'Групп. онлайн';
    else if (isOffline)            cat = 'Групп. офлайн';
    else if (isOnline)             cat = 'Групп. онлайн';

    // Подбор тарифа: сначала точное совпадение цена+размер пакета, потом только цена
    let t = null;
    if (catPrice) {
      if (perPack) t = tariffs.find(x => x.price === catPrice && x.lessons === perPack) || null;
      if (!t) t = tariffs.find(x => x.price === catPrice) || null;
    }
    if (!cat && t) cat = t.cat;
    if (!perPack && t) perPack = t.lessons;
    if (!perPack) perPack = 1;

    const lessons = perPack * qty;
    // Срок действия пакета. Общее правило: 1 занятие — месяц, 4 — три, 10 — полгода.
    // Отдельного срока у подарков нет —
    // они живут по тому же правилу, что и обычные покупки.
    const months = validityMonths(lessons);
    return { cat: cat || 'Другое', lessons: lessons, months: months, label: cat ? `${cat} ×${lessons}` : 'Другое' };
  }

  return { identifyProduct, lessonCategory, fromEntries, calculate, forEntries, validityMonths, expiryDate, applyOverrides, withoutPacks };
})();
