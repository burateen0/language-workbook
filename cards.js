'use strict';
/* Карточки: интервальное повторение словаря.
   - Недельные курсы (decks/*.js): как в «1100 Words» — 4 дня по 5 новых слов + 5-й день повторения недели.
   - Мои колоды: из словаря теста (кнопка «В карточки») или от ИИ (промт «Набор слов по теме»).
   - Повторение по интервалам (Leitner/SM-2 упрощённо): Не помню / Трудно / Помню / Легко.
   Хранение — в localStorage (через DB из store.js), входит в резервную копию.
   Подключается до app.js; использует его глобальные функции (h, $, TL, speak, toast…) только при вызове. */

const SRS_INT = [0, 1, 3, 7, 14, 30, 60, 120, 240];
const pad2 = (n) => String(n).padStart(2, '0');
const dateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayStr = () => dateStr(new Date());
function addDays(iso, n) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return dateStr(d); }
const DAYS_PER_WEEK = 5; // 4 дня новых слов + 1 день повторения

/* ================================================================ данные */
const cardsDB = {
  decks: () => DB.read('cards:decks', []),
  saveDecks: (v) => DB.write('cards:decks', v),
  srs: () => DB.read('cards:srs', {}),
  saveSrs: (v) => DB.write('cards:srs', v),
  plans: () => DB.read('cards:plans', {}),
  savePlans: (v) => DB.write('cards:plans', v),
};

/* "word[reading]=перевод; …; ~идиома=значение" → карточки. Перевод может содержать ';' — склеиваем куски без '='. */
function parseDayStr(str, prefix) {
  const parts = [];
  for (const piece of String(str).split(';')) {
    if (piece.includes('=') || !parts.length) parts.push(piece);
    else parts[parts.length - 1] += ';' + piece;
  }
  return parts.map((p) => {
    const s = p.trim();
    const idiom = s.startsWith('~');
    const i = s.indexOf('=');
    let w = s.slice(idiom ? 1 : 0, i).trim();
    const ru = s.slice(i + 1).trim();
    let r = '';
    const m = w.match(/^(.*?)\[(.*?)\]$/);
    if (m) { w = m[1].trim(); r = m[2].trim(); }
    return { id: `${prefix}:${w}`, w, r, ru, idiom };
  }).filter((c) => c.w && c.ru);
}

let _courses = null;
function builtinCourses() {
  if (_courses) return _courses;
  _courses = (window.BUILTIN_COURSES || []).map((c) => ({
    ...c,
    weeks: c.weeks.map((days, wi) => ({
      n: wi + 1,
      days: days.map((str, di) => ({ n: di + 1, cards: parseDayStr(str, `${c.id}:${wi + 1}.${di + 1}`) })),
    })),
  }));
  return _courses;
}
const coursesFor = (lang) => builtinCourses().filter((c) => c.lang === lang);
const weekCards = (course, wi) => course.weeks[wi].days.flatMap((d) => d.cards);

/* Все карточки языка: id → {card, deckTitle} */
function cardIndex(lang) {
  const idx = new Map();
  for (const c of coursesFor(lang)) {
    for (const w of c.weeks) for (const d of w.days) for (const card of d.cards) idx.set(card.id, { card, from: `${c.title} · неделя ${w.n}` });
  }
  for (const deck of cardsDB.decks().filter((d) => d.lang === lang)) {
    for (const card of deck.cards) idx.set(card.id, { card, from: deck.title, deck });
  }
  return idx;
}

function dueCards(lang, date = todayStr()) {
  const srs = cardsDB.srs();
  const out = [];
  for (const [id, { card }] of cardIndex(lang)) {
    const r = srs[id];
    if (r && r.due <= date) out.push(card);
  }
  return out.sort((a, b) => (srs[a.id].due).localeCompare(srs[b.id].due));
}

function gradeCard(id, g) {
  const srs = cardsDB.srs();
  const t = todayStr();
  const r = srs[id] || { b: 0, n: 0, l: 0 };
  if (g === 'again') { r.b = 0; r.l = (r.l || 0) + 1; r.due = t; }
  else if (g === 'hard') { r.b = Math.max(1, r.b); r.due = addDays(t, Math.max(1, Math.round(SRS_INT[r.b] / 2))); }
  else if (g === 'good') { r.b = Math.min(SRS_INT.length - 1, r.b + 1); r.due = addDays(t, SRS_INT[r.b]); }
  else if (g === 'easy') { r.b = Math.min(SRS_INT.length - 1, r.b + 2); r.due = addDays(t, SRS_INT[r.b]); }
  r.n = (r.n || 0) + 1;
  r.last = t;
  srs[id] = r;
  cardsDB.saveSrs(srs);
  return r;
}

/* ---------- план недельного курса: step = неделя*5 + день (0..3 — новые слова, 4 — повторение недели) */
function planOf(courseId) { return cardsDB.plans()[courseId] || null; }
function setPlan(courseId, plan) { const p = cardsDB.plans(); if (plan) p[courseId] = plan; else delete p[courseId]; cardsDB.savePlans(p); }
function completeStep(course) {
  const plan = planOf(course.id) || { step: 0 };
  plan.step = Math.min(plan.step + 1, course.weeks.length * DAYS_PER_WEEK);
  plan.last = todayStr();
  setPlan(course.id, plan);
}

/* ---------- мои колоды */
function addDeck({ lang, title, source, sourceId, level, cards }) {
  const decks = cardsDB.decks();
  let deck = sourceId ? decks.find((d) => d.sourceId === sourceId) : null;
  if (!deck) {
    deck = { id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), lang, title, source, sourceId: sourceId || null, level: level || '', created: todayStr(), cards: [] };
    decks.push(deck);
  }
  const have = new Set(deck.cards.map((c) => c.w.toLowerCase()));
  let added = 0;
  for (const c of cards) {
    if (!c.w || !c.ru || have.has(c.w.toLowerCase())) continue;
    have.add(c.w.toLowerCase());
    deck.cards.push({ ...c, id: `${deck.id}:${c.w}` });
    added++;
  }
  cardsDB.saveDecks(decks);
  return { deck, added };
}
function deleteDeck(id) {
  const decks = cardsDB.decks();
  const deck = decks.find((d) => d.id === id);
  if (!deck) return;
  const srs = cardsDB.srs();
  for (const c of deck.cards) delete srs[c.id];
  cardsDB.saveSrs(srs);
  cardsDB.saveDecks(decks.filter((d) => d.id !== id));
}
/* словарь теста (normalizeTest) → карточки */
const vocabToCards = (vocab) => vocab.map((v) => ({
  w: v.word, r: v.reading || '', ru: plain(v.ru), forms: v.forms || '', g: v.gender || '', ex: plain(v.example || ''), exru: v.example_ru || '',
}));
/* JSON колоды от ИИ → карточки */
function importDeckJson(obj, fallbackLang) {
  const lang = (LANGS[String(obj.language || '').slice(0, 2)] && String(obj.language).slice(0, 2)) || fallbackLang;
  const list = Array.isArray(obj.cards) ? obj.cards : Array.isArray(obj.vocabulary) ? obj.vocabulary : [];
  const cards = list.map((v) => ({
    w: plain(v.word ?? v.zh ?? v.front ?? ''), r: plain(v.reading ?? v.py ?? v.pinyin ?? v.ipa ?? ''), ru: plain(v.ru ?? v.translation ?? v.back ?? ''),
    forms: String(v.forms ?? v.plural ?? ''), g: String(v.gender ?? '').toLowerCase().charAt(0), ex: plain(v.example ?? ''), exru: String(v.example_ru ?? ''),
  })).filter((c) => c.w && c.ru);
  if (!cards.length) throw new Error('В JSON нет карточек ("cards": [{"word", "ru", …}]).');
  return { lang, ...addDeck({ lang, title: String(obj.title || 'Набор слов'), source: 'ai', level: obj.level, cards }) };
}

/* ================================================================ промты */
function deckPrompt(lang, topic, level, count) {
  const L = LANGS[lang];
  const zh = L.engine === 'zh';
  const wordRule = zh
    ? '"word" — слово иероглифами (упрощёнными), "reading" — пиньинь с тонами (знаками, через пробел между слогами только у фраз)'
    : lang === 'en'
      ? '"word" — слово или выражение (глаголы без to, фразовые глаголы и коллокации целиком), "reading" — транскрипция IPA (британская)'
      : `"word" — слово; существительные С АРТИКЛЕМ (${lang === 'de' ? 'der/die/das' : lang === 'fr' ? 'le/la/l\'' : 'il/lo/la/l\''}), "gender" — ${lang === 'de' ? '"m"/"f"/"n"' : '"m"/"f"'}, "forms" — ${lang === 'de' ? 'мн. число существительного или 3 формы сильного глагола' : 'женская форма / мн. число / неправильные формы, если важны'}; "reading" оставь пустым`;
  return `Ты — методист и автор учебников ${L.gen} языка для русскоговорящих.

Составь набор карточек для запоминания лексики.
- Язык: ${L.name.toLowerCase()} (код "${lang}"), уровень ученика: ${level} (${L.levelSystem}).
- Тема: «${topic}».
- Количество: ${count} единиц — самые полезные для этой темы и уровня слова и устойчивые выражения (существительные, глаголы, прилагательные, коллокации${zh ? ', счётные слова при необходимости' : ''}). Без слишком простых слов уровнем ниже и без редкой узкой лексики.
- Поля карточки: ${wordRule}; "ru" — короткий точный перевод (1–3 значения через запятую); "example" — короткое естественное предложение-пример на изучаемом языке${zh ? ' (только иероглифы, без пиньиня и фигурных скобок)' : ''}; "example_ru" — его перевод.
- Порядок — от более частотных к менее частотным, близкие по смыслу слова рядом.

Выдай ТОЛЬКО блок \`\`\`json … \`\`\` строго такого вида:
\`\`\`json
{"schema": "deck/v1", "language": "${lang}", "title": "${topic}", "level": "${level}",
 "cards": [{"word": "…", "reading": "…", ${zh || lang === 'en' ? '' : '"gender": "…", "forms": "…", '}"ru": "…", "example": "…", "example_ru": "…"}]}
\`\`\``;
}

function wordsPracticePrompt(lang, title, cards) {
  const words = cards.map((c) => c.w).join(', ');
  const text = `[Текста нет. Напиши сам короткий связный текст, в котором естественно использованы ВСЕ эти слова (выдели их **жирным**), и построй задания так, чтобы каждое слово встретилось минимум в двух заданиях. Слова (${title}): ${words}]`;
  return generatePrompt(text, '', [], `слова из набора «${title}»`, 'short');
}

/* ================================================================ тест по словам (локально, без ИИ) */
function buildWordsTest(lang, title, cards, level) {
  const L = LANGS[lang];
  const zh = L.engine === 'zh';
  const words = cards.filter((c) => !c.idiom);
  const idioms = cards.filter((c) => c.idiom);
  const seed = title + cards.length;
  const shuffled = seededShuffle(words, seed);
  const chunks = [];
  for (let i = 0; i < shuffled.length; i += 7) chunks.push(shuffled.slice(i, i + 7));
  const tasks = [];
  const label = (c) => (zh ? c.w : c.w);
  chunks.forEach((ch, i) => tasks.push({
    id: 'A' + (chunks.length > 1 ? i + 1 : ''), type: 'matching', title: 'Слово ↔ перевод', instruction: 'Сопоставьте слова с переводом.',
    items: ch.map((c) => ({ left: label(c), answer: c.ru })),
  }));
  const pool = words.map((c) => c.w);
  const mcItems = seededShuffle(words, seed + '/' + (1)).slice(0, 6).map((c, i) => {
    const others = seededShuffle(pool.filter((w) => w !== c.w), seed + '/' + (i)).slice(0, 3);
    return { question: `«${c.ru}»`, options: seededShuffle([c.w, ...others], seed + 7 * i), answer: c.w };
  });
  if (mcItems.length >= 2) tasks.push({ id: 'B', type: 'multiple_choice', title: 'Выберите слово', instruction: 'Какое слово имеет такое значение?', items: mcItems });
  if (zh) {
    const py = seededShuffle(words.filter((c) => c.r), seed + '/' + (2)).slice(0, 5);
    if (py.length) tasks.push({ id: 'C', type: 'pinyin', title: 'Пиньинь и тоны', instruction: 'Напишите пиньинь с тонами (можно цифрами: ni3 hao3).', items: py.map((c) => ({ text: c.w, ru: c.ru, answers: [c.r] })) });
    const hz = seededShuffle(words, seed + '/' + (3)).slice(0, 5);
    tasks.push({ id: 'D', type: 'gap_fill', title: 'Напишите иероглифами', instruction: 'Напишите слово иероглифами по переводу и пиньиню.', items: hz.map((c) => ({ text: `${c.ru} (${c.r}) → ___`, answers: [[c.w]] })) });
  } else {
    const typed = seededShuffle(words, seed + '/' + (3)).slice(0, 6);
    tasks.push({
      id: 'C', type: 'gap_fill', title: 'Напишите слово', instruction: 'Напишите слово по переводу (с артиклем, если он указан в карточке).',
      items: typed.map((c) => {
        const bare = c.w.replace(ARTICLE_RE, '').trim();
        return { text: `${c.ru} → ___`, answers: [[...new Set([c.w, bare])]] };
      }),
    });
  }
  if (idioms.length >= 2) tasks.push({ id: 'I', type: 'matching', title: 'Идиомы', instruction: 'Сопоставьте идиомы со значением.', items: idioms.map((c) => ({ left: c.w, answer: c.ru })) });
  return {
    schema: zh ? 'chinesetest/v1' : 'workbook/v2', language: lang,
    meta: { title: `Слова: ${title}`, level: level || perLang(lang).level, topic: 'Повторение слов', round: 1, grammar_topics: [] },
    text: null, review: null,
    vocabulary: cards.map((c) => (zh ? { zh: c.w, py: c.r, ru: c.ru, example: c.ex || '', example_ru: c.exru || '' }
      : { word: c.w, ipa: c.r, plural: c.forms || '', gender: c.g || '', ru: c.ru, example: c.ex || '', example_ru: c.exru || '' })),
    grammar_notes: [],
    sections: [{ title: 'Слова', tasks }],
  };
}
async function openWordsTest(lang, title, cards, level) {
  if (cards.length < 4) return toast('Для теста нужно хотя бы 4 слова', true);
  const { id } = await api('/api/test', { test: buildWordsTest(lang, title, cards, level), lang });
  location.hash = '#test=' + id;
}

/* ================================================================ экран «Карточки» */
function renderCards() {
  stopTimer();
  S.test = null;
  $('#bar-slot').replaceChildren();
  $('#topbar-center').replaceChildren(
    h('a', { class: 'btn sm', href: '#' }, '📝 Тесты'),
    h('a', { class: 'btn sm on', href: '#cards' }, '🗂 Карточки'));
  document.title = `Карточки — ${TL.name} — Language Workbook`;
  const lang = TL.code;
  const srs = cardsDB.srs();
  const t = todayStr();
  const idx = cardIndex(lang);
  let learned = 0, mature = 0, dueTomorrow = 0;
  for (const id of idx.keys()) {
    const r = srs[id];
    if (!r) continue;
    learned++;
    if (r.b >= 4) mature++;
    if (r.due <= addDays(t, 1)) dueTomorrow++;
  }
  const due = dueCards(lang);

  const picker = h('div', { class: 'langs' }, LANG_ORDER.map((code) => {
    const L = LANGS[code];
    const n = dueCards(code).length;
    return h('button', { class: 'lang-card' + (code === lang ? ' on' : ''), style: `--h:${L.hue}`, onclick: () => { if (code !== lang) { setLang(code); renderCards(); } } },
      h('span', { class: 'lang-badge' }, L.badge),
      h('span', null, h('b', null, L.name), h('span', { class: 'n' }, n ? `к повторению: ${n}` : 'нет повторений')));
  }));

  const todayCard = h('div', { class: 'card' },
    h('h2', null, 'Сегодня'),
    h('div', { class: 'row' },
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', null, due.length), h('span', null, 'к повторению')),
        h('div', { class: 'stat' }, h('b', null, learned), h('span', null, 'слов в изучении')),
        h('div', { class: 'stat' }, h('b', null, mature), h('span', null, 'выучено (≥ 2 недель)')),
        h('div', { class: 'stat' }, h('b', null, Math.max(0, dueTomorrow - due.length)), h('span', null, 'на завтра'))),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', disabled: !due.length, onclick: () => startSession({ title: 'Повторение', cards: due, mode: 'review' }) },
        due.length ? `🔁 Повторить (${due.length})` : '✓ Всё повторено')),
    h('p', { class: 'small muted', style: 'margin-bottom:0' },
      'Повторение по интервалам: «Помню» отодвигает слово на 1 → 3 → 7 → 14 → 30… дней, «Не помню» возвращает его в начало. ',
      'Достаточно 10–15 минут в день: сначала повторение, потом новые слова.'));

  const courseCards = coursesFor(lang).map(renderCourseCard);
  const decks = cardsDB.decks().filter((d) => d.lang === lang);

  $('#view').replaceChildren(
    picker,
    h('div', { class: 'grid-2' },
      h('div', null, todayCard, ...courseCards,
        courseCards.length ? null : h('div', { class: 'card' }, h('h2', null, 'Недельный курс'),
          h('p', { class: 'muted' }, `Для языка «${TL.name}» встроенного недельного курса пока нет. Создайте набор слов по теме через ИИ (справа) — он будет повторяться так же.`))),
      h('div', null, renderDecksCard(decks, srs), renderAiDeckCard())),
  );
}

function renderCourseCard(course) {
  const plan = planOf(course.id);
  const total = course.weeks.length * DAYS_PER_WEEK;
  const t = todayStr();
  const body = [];
  if (!plan) {
    body.push(h('p', null, course.note),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => { setPlan(course.id, { step: 0, started: t, last: null }); renderCards(); } }, '▶ Начать с недели 1'),
        h('span', { class: 'muted small' }, 'или выберите неделю в сетке ниже')));
  } else if (plan.step >= total) {
    body.push(h('div', { class: 'notice' }, '🎉 Курс пройден! Слова остаются в повторении по интервалам.'));
  } else {
    const wi = Math.floor(plan.step / DAYS_PER_WEEK), di = plan.step % DAYS_PER_WEEK;
    const week = course.weeks[wi];
    const waiting = plan.last === t;
    const title = di < 4 ? `Неделя ${wi + 1} · День ${di + 1}` : `Неделя ${wi + 1} · День 5 — повторение недели`;
    const run = () => {
      if (di < 4) {
        startSession({ title, cards: week.days[di].cards, mode: 'learn', onDone: () => completeStep(course) });
      } else {
        startSession({ title, cards: weekCards(course, wi), mode: 'week', onDone: () => completeStep(course) });
      }
    };
    body.push(
      h('div', { class: 'progress-line' }, h('span', { style: `width:${Math.round((100 * plan.step) / total)}%` })),
      h('p', { class: 'small muted' }, `Пройдено ${plan.step} из ${total} дней (${Math.round((100 * plan.step) / total)}%).`),
      h('div', { class: 'today-step' },
        h('div', null, h('b', null, title),
          h('div', { class: 'small muted' }, di < 4
            ? `${week.days[di].cards.length} новых: ` + week.days[di].cards.map((c) => c.w).join(', ')
            : 'Все слова недели: карточки, затем тест недели.')),
        waiting
          ? h('div', { class: 'col-r' }, h('span', { class: 'small muted' }, 'Следующий день откроется завтра'),
            h('button', { class: 'btn sm', onclick: run }, 'Всё равно продолжить'))
          : h('button', { class: 'btn primary', onclick: run }, di < 4 ? '📖 Учить' : '🔁 Повторить неделю')),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { class: 'btn sm', onclick: () => openWordsTest(course.lang, `${course.title}, неделя ${wi + 1}`, weekCards(course, wi).filter((c) => (cardsDB.srs()[c.id]) || di === 4), course.level) }, '📝 Тест недели'),
        h('button', { class: 'btn sm', onclick: async () => {
          const ok = await copyText(wordsPracticePrompt(course.lang, `${course.title}, неделя ${wi + 1}`, weekCards(course, wi)));
          toast(ok ? 'Промт скопирован: ИИ сделает упражнения на слова недели. JSON вставьте на странице «Тесты».' : 'Не удалось скопировать', !ok);
        } }, '📋 Промт: упражнения ИИ на слова недели')));
  }
  const grid = h('div', { class: 'weeks' }, course.weeks.map((w, wi) => {
    const step = plan ? plan.step : -1;
    const state = step >= (wi + 1) * DAYS_PER_WEEK ? 'done' : step >= wi * DAYS_PER_WEEK && plan ? 'cur' : '';
    return h('button', { class: 'wk ' + state, title: `Неделя ${w.n}`, onclick: () => showWeek(course, wi) }, w.n);
  }));
  return h('div', { class: 'card' },
    h('div', { class: 'row', style: 'margin-bottom:6px' }, h('h2', { style: 'margin:0' }, course.title), h('span', { class: 'chip' }, course.level), h('span', { class: 'spacer' }),
      plan ? h('button', { class: 'btn sm danger', title: 'Сбросить прогресс курса (слова в повторении останутся)', onclick: () => {
        if (confirm('Сбросить план курса? Уже изученные слова останутся в повторении.')) { setPlan(course.id, null); renderCards(); }
      } }, 'Сброс') : null),
    body, h('details', { class: 'weeks-box' }, h('summary', null, 'Все недели'), grid));
}

function showWeek(course, wi) {
  const week = course.weeks[wi];
  const plan = planOf(course.id);
  const srs = cardsDB.srs();
  modal(
    h('h2', null, `${course.title} · неделя ${week.n}`),
    week.days.map((d) => h('div', { class: 'week-day' },
      h('h3', null, `День ${d.n}`),
      h('table', { class: 'vt mini' }, h('tbody', null, d.cards.map((c) => h('tr', null,
        h('td', { class: 'w' }, h('span', { style: 'cursor:pointer', title: 'Произнести', onclick: () => speak(c.w) }, c.w), c.r ? h('div', { class: 'small muted' }, c.r) : null),
        h('td', null, c.idiom ? h('span', { class: 'chip info' }, 'идиома') : null, ' ', c.ru),
        h('td', { class: 'small muted', style: 'white-space:nowrap' }, srs[c.id] ? `↻ ${srs[c.id].due}` : ''))))))),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', { class: 'btn', onclick: () => { closeModal(); startSession({ title: `Неделя ${week.n}`, cards: weekCards(course, wi), mode: 'week' }); } }, '🔁 Карточки недели'),
      h('button', { class: 'btn', onclick: () => { closeModal(); openWordsTest(course.lang, `${course.title}, неделя ${week.n}`, weekCards(course, wi), course.level); } }, '📝 Тест недели'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm', onclick: () => {
        if (plan && !confirm(`Перейти к неделе ${week.n}? Прогресс курса переместится на её первый день.`)) return;
        setPlan(course.id, { step: wi * DAYS_PER_WEEK, started: (plan && plan.started) || todayStr(), last: null });
        closeModal(); renderCards();
      } }, plan ? 'Перейти к этой неделе' : 'Начать с этой недели')));
}

function renderDecksCard(decks, srs) {
  const t = todayStr();
  const rows = decks.length ? decks.map((d) => {
    const fresh = d.cards.filter((c) => !srs[c.id]);
    const due = d.cards.filter((c) => srs[c.id] && srs[c.id].due <= t);
    return h('div', { class: 'deck-row' },
      h('div', { style: 'flex:1;min-width:0' },
        h('b', { class: 't', title: d.title }, d.title),
        h('div', { class: 'small muted' }, `${d.cards.length} карт. · новых ${fresh.length} · к повторению ${due.length}${d.source === 'test' ? ' · из теста' : d.source === 'ai' ? ' · от ИИ' : ''}`)),
      h('button', { class: 'btn sm primary', disabled: !fresh.length && !due.length, onclick: () => startSession({
        title: d.title, cards: [...due, ...fresh.slice(0, settings.newPerDay || 10)], mode: 'mixed', newIds: new Set(fresh.map((c) => c.id)),
      }) }, fresh.length ? `Учить (${Math.min(fresh.length, settings.newPerDay || 10)} нов.)` : 'Повторить'),
      h('button', { class: 'btn sm', title: 'Пройти все карточки колоды', onclick: () => startSession({ title: d.title, cards: d.cards, mode: 'week' }) }, 'Все'),
      h('button', { class: 'btn sm', title: 'Тест по словам колоды', onclick: () => openWordsTest(d.lang, d.title, d.cards, d.level) }, '📝'),
      h('button', { class: 'btn sm', title: 'Экспорт в Anki', onclick: () => exportDeckAnki(d) }, '⬇'),
      h('button', { class: 'btn sm danger', title: 'Удалить колоду', onclick: () => { if (confirm(`Удалить колоду «${d.title}»?`)) { deleteDeck(d.id); renderCards(); } } }, '✕'));
  }) : [h('p', { class: 'muted' }, 'Пока нет своих колод. Их можно создать из словаря любого теста (кнопка «➕ В карточки») или попросить ИИ составить набор слов по теме (ниже).')];
  const perDay = h('select', { class: 'sel', style: 'width:auto' }, [5, 10, 15, 20].map((n) => h('option', { value: n, selected: (settings.newPerDay || 10) === n }, n)));
  perDay.addEventListener('change', () => { settings.newPerDay = +perDay.value; saveSettings(); renderCards(); });
  return h('div', { class: 'card' },
    h('div', { class: 'row', style: 'margin-bottom:8px' }, h('h2', { style: 'margin:0' }, 'Мои колоды'), h('span', { class: 'spacer' }),
      h('label', { class: 'small muted' }, 'новых за раз: ', perDay)),
    rows);
}

function renderAiDeckCard() {
  const lang = TL.code;
  const p = perLang();
  const topics = (isZh() ? TOPICS.hsk : TOPICS.cefr)[p.level] || [];
  const units = (COURSES[lang] || []).filter((c) => c.kind !== 'grammar');
  const topicInp = h('input', { class: 'txt', placeholder: 'Тема, например: «Путешествия» или юнит учебника', value: p.deckTopic || '' });
  topicInp.addEventListener('input', () => { p.deckTopic = topicInp.value; saveSettings(); });
  const chips = h('div', { class: 'chips' }, topics.map((tp) => h('button', { class: 'chip btnlike', onclick: () => { topicInp.value = tp; p.deckTopic = tp; saveSettings(); } }, tp)));
  const unitSel = units.length ? h('select', { class: 'sel' },
    h('option', { value: '' }, '…или юнит учебника'),
    units.map((c) => h('optgroup', { label: `${c.title} (${c.level})` }, c.units.map((u, i) => h('option', { value: `${c.id}|${i}` }, `${(c.start || 1) + i}. ${u.title}`))))) : null;
  if (unitSel) unitSel.addEventListener('change', () => {
    const [cid, i] = unitSel.value.split('|');
    const c = units.find((x) => x.id === cid);
    if (!c) return;
    const u = c.units[+i];
    topicInp.value = c.kind === 'course' ? `${u.title} — ${u.topic}` : `${u.title} (${c.title}, юнит ${(c.start || 1) + +i})`;
    p.deckTopic = topicInp.value; saveSettings();
  });
  const countSel = h('select', { class: 'sel', style: 'width:auto' }, [15, 20, 30, 40].map((n) => h('option', { value: n, selected: n === 20 }, n)));
  const area = h('textarea', { class: 'big', style: 'min-height:90px', placeholder: 'Вставьте ответ ИИ с JSON колоды…' });
  const err = h('div');
  const add = (raw) => {
    err.replaceChildren();
    try {
      const { lang: l, deck, added } = importDeckJson(parseLenient(raw), lang);
      toast(`Колода «${deck.title}»: добавлено ${added} карточек`);
      if (l !== TL.code) setLang(l);
      renderCards();
    } catch (e) { err.replaceChildren(h('div', { class: 'error-box' }, e.message)); }
  };
  return h('div', { class: 'card' },
    h('h2', null, 'Набор слов по теме через ИИ'),
    h('p', { class: 'sub' }, `ИИ составит колоду (${TL.name.toLowerCase()}, уровень ${p.level}) — она попадёт в «Мои колоды» и в ежедневное повторение.`),
    h('div', { class: 'row' }, topicInp),
    unitSel ? h('div', { class: 'row' }, unitSel) : null,
    h('div', { class: 'row' }, chips),
    h('div', { class: 'row' },
      h('label', { class: 'small muted' }, 'Слов: ', countSel),
      h('button', { class: 'btn primary', onclick: async () => {
        const topic = topicInp.value.trim();
        if (!topic) return toast('Укажите тему', true);
        const ok = await copyText(deckPrompt(lang, topic, p.level, +countSel.value));
        toast(ok ? 'Промт скопирован. Отправьте его ИИ, а JSON вставьте ниже.' : 'Не удалось скопировать', !ok);
      } }, '📋 Скопировать промт')),
    area, err,
    h('div', { class: 'row', style: 'margin-top:10px' },
      h('button', { class: 'btn primary', onclick: () => add(area.value) }, '➕ Добавить колоду'),
      h('button', { class: 'btn', onclick: async () => {
        try { area.value = await navigator.clipboard.readText(); add(area.value); } catch { toast('Браузер не дал прочитать буфер — вставьте вручную (Ctrl+V)', true); }
      } }, 'Вставить из буфера')));
}

function exportDeckAnki(d) {
  const lines = d.cards.map((c) => [c.w, [c.r, c.forms].filter(Boolean).join(' · '), c.ru, (c.ex || '') + (c.exru ? ' — ' + c.exru : '')]
    .map((x) => String(x).replace(/\t|\n/g, ' ')).join('\t'));
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${d.title.replace(/[\\/:*?"<>|]/g, '_')}.txt` });
  document.body.append(a); a.click(); a.remove();
}

/* ================================================================ сессия карточек */
/* mode: learn — новые слова (знакомство → проверка), review — повторение по сроку,
   week — пройти все карточки (повторение недели; оценки тоже идут в интервалы), mixed — колода: повторение + новые */
const SES = { q: [], i: 0, cur: null, flipped: false, stats: null, opts: null };
const CARD_MODES = { flip: 'Слово → перевод', reverse: 'Перевод → слово', type: 'Перевод → напечатать' };

function startSession(opts) {
  const cards = opts.cards.filter(Boolean);
  if (!cards.length) return toast('Нет карточек');
  const learnIds = new Set(opts.mode === 'learn' ? cards.map((c) => c.id) : opts.newIds ? cards.filter((c) => opts.newIds.has(c.id)).map((c) => c.id) : []);
  const intro = cards.filter((c) => learnIds.has(c.id)).map((c) => ({ card: c, intro: true }));
  const quiz = seededShuffle(cards, String(Date.now())).map((c) => ({ card: c }));
  Object.assign(SES, { q: [...intro, ...quiz], i: 0, flipped: false, opts, learnIds, stats: { again: 0, hard: 0, good: 0, easy: 0, total: quiz.length, seen: new Set() } });
  renderSession();
}

function sessionKeys(e) {
  if (!$('.fc-wrap') || $('.modal-back')) return;
  if (e.target.matches && e.target.matches('input, textarea, select')) {
    if (e.key === 'Enter' && e.target.classList.contains('fc-type')) { e.preventDefault(); $('#fc-check') && $('#fc-check').click(); }
    return;
  }
  const item = SES.q[SES.i];
  if (!item) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (item.intro) nextCard(); else if (!SES.flipped) flip(); else grade('good'); }
  if (SES.flipped && !item.intro) {
    const g = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' }[e.key];
    if (g) { e.preventDefault(); grade(g); }
  }
  if (e.key === 's' || e.key === 'ы') speak(item.card.w);
}
document.addEventListener('keydown', sessionKeys);

function cardBack(c, noRu) {
  return h('div', { class: 'fc-back' },
    noRu ? null : h('div', { class: 'fc-ru' }, c.ru),
    [c.r, c.forms].filter(Boolean).length ? h('div', { class: 'fc-rd' }, [c.r, c.forms].filter(Boolean).join(' · ')) : null,
    c.ex ? h('div', { class: 'fc-ex' }, h('div', { class: 'exl' }, c.ex), c.exru ? h('div', { class: 'muted small' }, c.exru) : null) : null);
}
const wordEl = (c) => h('div', { class: 'fc-word' + (c.g ? ' g-' + c.g : '') + (c.idiom ? ' idiom' : '') }, c.w);

function renderSession() {
  const item = SES.q[SES.i];
  if (!item) return finishSession();
  const c = item.card;
  SES.cur = c; SES.flipped = false;
  const mode = settings.cardMode || 'flip';
  const left = SES.q.length - SES.i;
  const head = h('div', { class: 'fc-head' },
    h('b', null, SES.opts.title),
    h('span', { class: 'muted small' }, item.intro ? 'новое слово' : `осталось: ${left}`),
    h('span', { class: 'spacer' }),
    h('select', { class: 'sel', style: 'width:auto', title: 'Режим карточек', onchange: (e) => { settings.cardMode = e.target.value; saveSettings(); renderSession(); } },
      Object.entries(CARD_MODES).map(([k, l]) => h('option', { value: k, selected: k === mode }, l))),
    h('button', { class: 'btn sm', onclick: () => { if (confirm('Закончить сессию? Уже выставленные оценки сохранены.')) renderCards(); } }, '✕'));
  const say = h('button', { class: 'say big-say', title: 'Произнести (S)', onclick: () => speak(c.w) }, '🔊');
  let face;
  if (item.intro) {
    face = h('div', { class: 'fc intro' }, h('div', { class: 'fc-front' }, wordEl(c), say), cardBack(c),
      h('div', { class: 'fc-actions' }, h('button', { class: 'btn primary', onclick: nextCard }, 'Запомнил → дальше (пробел)')));
    if (settings.autoSpeak !== false) speak(c.w);
  } else if (mode === 'flip') {
    face = h('div', { class: 'fc', onclick: (e) => { if (!SES.flipped && !e.target.closest('button')) flip(); } },
      h('div', { class: 'fc-front' }, wordEl(c), say),
      h('div', { class: 'fc-hint muted small', id: 'fc-hint' }, 'Вспомните перевод и нажмите на карточку (пробел)'),
      h('div', { id: 'fc-reveal' }));
    if (settings.autoSpeak !== false) speak(c.w);
  } else {
    const typing = mode === 'type';
    const inp = typing ? h('input', { class: 'txt fc-type', placeholder: isZh() ? 'иероглифы или пиньинь…' : 'напечатайте слово…', autocomplete: 'off', spellcheck: 'false' }) : null;
    face = h('div', { class: 'fc' },
      h('div', { class: 'fc-front' }, h('div', { class: 'fc-ru big' }, c.ru)),
      typing ? h('div', { class: 'row', style: 'justify-content:center' }, inp, h('button', { class: 'btn primary', id: 'fc-check', onclick: () => checkTyped(inp.value) }, 'Проверить')) : null,
      h('div', { class: 'fc-hint muted small', id: 'fc-hint' }, typing ? 'Enter — проверить' : 'Вспомните слово и нажмите пробел',
        typing ? null : h('button', { class: 'btn sm', style: 'margin-left:8px', onclick: flip }, 'Показать')),
      h('div', { id: 'fc-reveal' }));
    if (typing) setTimeout(() => inp.focus(), 30);
  }
  const prog = h('div', { class: 'progress-line' }, h('span', { style: `width:${Math.round((100 * SES.i) / SES.q.length)}%` }));
  $('#view').replaceChildren(h('div', { class: 'fc-wrap' }, head, prog, face,
    h('p', { class: 'small muted', style: 'text-align:center' }, 'Клавиши: пробел — перевернуть/«Помню», 1–4 — оценка, S — озвучить')));
}

function flip(verdict) {
  if (SES.flipped) return;
  SES.flipped = true;
  const c = SES.cur;
  const mode = settings.cardMode || 'flip';
  const reveal = $('#fc-reveal');
  const hint = $('#fc-hint');
  if (hint) hint.remove();
  const btn = (g, label, cls) => h('button', { class: 'btn ' + cls, onclick: () => grade(g) }, label);
  reveal.replaceChildren(
    verdict || null,
    mode === 'flip' ? cardBack(c) : h('div', { class: 'fc-back' }, h('div', { class: 'fc-front' }, wordEl(c), h('button', { class: 'say big-say', onclick: () => speak(c.w) }, '🔊')), cardBack(c, true)),
    h('div', { class: 'fc-actions' },
      btn('again', '1 · Не помню', 'danger'), btn('hard', '2 · Трудно', ''), btn('good', '3 · Помню', 'primary'), btn('easy', '4 · Легко', '')));
  if (mode !== 'flip' && settings.autoSpeak !== false) speak(c.w);
}

function checkTyped(value) {
  const c = SES.cur;
  const bare = c.w.replace(ARTICLE_RE, '').trim();
  let res = gradeText(value, [c.w]);
  let noArticle = false;
  if (res.status !== 'correct' && bare !== c.w) {
    const r2 = gradeText(value, [bare]);
    if (r2.status === 'correct' && TL.code !== 'en') noArticle = true;
    if (r2.status === 'correct' || res.status === 'wrong') res = r2;
  }
  if (isZh() && res.status !== 'correct' && c.r && !CJK_RE.test(value)) res = gradePy(value, [c.r]);
  const ok = res.status === 'correct';
  const near = ['case', 'accent', 'tone'].includes(res.status) || res.typo;
  const verdict = h('div', { class: 'notice ' + (ok && !noArticle ? '' : ok || near ? 'info' : 'bad') },
    noArticle ? `Слово верно, но без артикля: ${c.w}` : ok ? '✓ Верно' : near ? `Почти: ${res.status === 'tone' ? 'тоны' : res.status === 'case' ? 'регистр' : res.status === 'accent' ? 'диакритика' : 'опечатка'} — проверьте написание` : `✗ Ваш ответ: «${value || '—'}»`);
  flip(verdict);
  const inp = $('.fc-type'); if (inp) inp.disabled = true;
  const chk = $('#fc-check'); if (chk) chk.remove();
}

function grade(g) {
  const item = SES.q[SES.i];
  if (!item || item.intro) return;
  const c = item.card;
  gradeCard(c.id, g);
  if (!SES.stats.seen.has(c.id)) { SES.stats[g]++; SES.stats.seen.add(c.id); }
  if (g === 'again') SES.q.push({ card: c });
  nextCard();
}
function nextCard() { SES.i++; renderSession(); }

function finishSession() {
  const st = SES.stats;
  if (SES.opts.onDone) SES.opts.onDone();
  const remembered = st.good + st.easy + st.hard;
  const words = [...new Set(SES.q.filter((x) => !x.intro).map((x) => x.card))];
  $('#view').replaceChildren(h('div', { class: 'fc-wrap' },
    h('div', { class: 'card', style: 'text-align:center' },
      h('h2', null, '✓ ' + SES.opts.title),
      h('div', { class: 'big-score pct ' + pctClass(st.total ? Math.round((100 * remembered) / st.total) : 100) }, `${remembered}/${st.total}`),
      h('p', { class: 'muted' }, `С первого раза: «Легко» ${st.easy}, «Помню» ${st.good}, «Трудно» ${st.hard}, «Не помню» ${st.again}.`),
      SES.opts.mode === 'week' || SES.opts.mode === 'learn'
        ? h('p', null, SES.opts.mode === 'week' ? 'Закрепите неделю тестом — ошибки попадут в банк ошибок.' : 'Слова добавлены в повторение: первый повтор — завтра.')
        : null,
      h('div', { class: 'row', style: 'justify-content:center' },
        words.length >= 4 ? h('button', { class: 'btn', onclick: () => openWordsTest(TL.code, SES.opts.title, words) }, '📝 Тест по этим словам') : null,
        h('button', { class: 'btn primary', onclick: renderCards }, 'Готово')))));
}
