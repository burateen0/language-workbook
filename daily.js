'use strict';
/* «Слова дня» (только английский): каждый день — новая страница по календарю.
   Старт: понедельник 30.11.2026. Неделя = 7 календарных дней:
     Пн–Чт — 5 новых слов: история, Sample Sentences, Definitions, идиома дня, повторение, свои предложения;
     Пт — Review всей недели (20 слов + 4 идиомы);
     Сб — практика по неделе (Sensible Sentences, идиомы в контексте, слово по определению);
     Вс — Words in Context + накопительное повторение прошлых недель.
   Страница дня — обычный тест движка (id daily-YYYY-MM-DD), поэтому работают проверка, банк ошибок и отчёт для ИИ.
   Данные: english_workbooks/tasks.js (daily_book.js); встроенный режим ниже — запасной, если EN_WORDS задан. */

const DAILY_START = '2026-11-30';
const DAILY_V = 3; // версия генератора: при изменении страницы дней пересобираются
const DOW_RU = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const DOW_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const DOW_KIND = ['День 1', 'День 2', 'День 3', 'День 4', 'Review', 'Практика', 'Повторение'];

const dayDiff = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);
function dailyInfo(date) {
  const idx = dayDiff(DAILY_START, date);
  const total = (typeof hasBook === 'function' && hasBook() ? bookWeekCount() : (window.EN_WORDS || { weeks: [] }).weeks.length) || 1;
  const cycle = Math.floor(idx / 7 / total);
  return { date, idx, week: Math.floor(idx / 7) % total, absWeek: Math.floor(idx / 7), cycle, dow: ((idx % 7) + 7) % 7 };
}
function fmtLong(date) {
  const d = new Date(date + 'T12:00:00');
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

/* ---------- данные недели */
const _weekCache = {};
function dailyWeek(wi) {
  if (_weekCache[wi]) return _weekCache[wi];
  const raw = window.EN_WORDS.weeks[wi];
  const texts = (window.EN_DAILY || {})[wi + 1] || [];
  const days = raw.map((str, di) => {
    const cards = parseDayStr(str, `en-words:${wi + 1}.${di + 1}`);
    const words = cards.filter((c) => !c.idiom);
    const idiom = cards.find((c) => c.idiom) || null;
    const tx = texts[di] || null;
    if (tx) {
      words.forEach((w, k) => { w.def = (tx.d || [])[k] || ''; });
      if (idiom && tx.i) { idiom.def = tx.i[0]; idiom.ex = tx.i[1]; }
    }
    return { n: di + 1, words, idiom, tx };
  });
  return (_weekCache[wi] = { n: wi + 1, days });
}
const weekWords = (w) => w.days.flatMap((d) => d.words);
const weekIdioms = (w) => w.days.map((d) => d.idiom).filter(Boolean);

/* "Предложение с ___ пропуском.=ответ/вариант" → gap_fill item */
function parseSentence(s) {
  const i = s.lastIndexOf('=');
  const text = s.slice(0, i).trim();
  const answers = s.slice(i + 1).split('/').map((x) => x.trim()).filter(Boolean);
  return { text, answers: [answers] };
}
const starToBold = (p) => String(p).replace(/\*([^*]+)\*/g, '**$1**');
const defOf = (w) => w.def || w.ru;

/* ---------- сборка страницы дня */
function dailyVocab(words, idioms) {
  return [
    ...words.map((w) => ({ word: w.w, ru: w.ru, example: w.def || '', example_ru: '' })),
    ...idioms.map((c) => ({ word: c.w, ru: c.ru, pos: 'идиома', example: [c.def, c.ex].filter(Boolean).join(' — '), example_ru: '' })),
  ];
}
function idiomNotes(idioms) {
  return idioms.map((c) => ({ title: c.w, explanation: `${c.def ? c.def + ' — ' : ''}${c.ru}`, examples: c.ex ? [c.ex] : [] }));
}
function matchingChunks(id, title, instruction, pairs, size, seed) {
  const list = seededShuffle(pairs, seed);
  const n = Math.ceil(list.length / size);
  const per = Math.ceil(list.length / n);
  const out = [];
  for (let k = 0; k < n; k++) {
    out.push({ id: id + (n > 1 ? k + 1 : ''), type: 'matching', title, instruction, items: list.slice(k * per, (k + 1) * per) });
  }
  return out;
}
/* слова прошлых дней для интервального повторения: этот + прошлая неделя (или накопительно) */
function earlierWords(info, count, cumulative) {
  const pool = [];
  const w = dailyWeek(info.week);
  if (!cumulative) {
    for (let d = 0; d < Math.min(info.dow, 4); d++) pool.push(...w.days[d].words);
    if (info.absWeek > 0) { const len = window.EN_WORDS.weeks.length; pool.push(...weekWords(dailyWeek((info.week - 1 + len) % len))); }
  } else {
    const weeksDone = Math.min(info.absWeek, window.EN_WORDS.weeks.length);
    for (let k = 0; k < weeksDone; k++) if (k !== info.week) pool.push(...weekWords(dailyWeek(k)));
  }
  return seededShuffle(pool, 'rev' + info.date).slice(0, count);
}
function typeByDefinition(id, title, words) {
  return {
    id, type: 'gap_fill', title, instruction: 'Напишите слово по определению (в начальной форме).',
    items: words.map((w) => ({ text: `${defOf(w)} → ___`, answers: [[w.w.replace(/\(e\)$/, ''), w.w]] })),
  };
}
function ownSentences(id, words) {
  return {
    id, type: 'open', title: 'Your Sentences · свои предложения',
    instruction: 'Составьте по одному своему предложению с каждым словом. Программа их не проверяет — их разберёт ИИ-репетитор (кнопка «Скопировать отчёт» после проверки).',
    items: words.map((w) => ({ text: `Write a sentence with **${w.w}** (${w.ru}).`, answers: [] })),
  };
}

function buildDailyTest(date) {
  if (hasBook()) return buildBookTest(date);
  const info = dailyInfo(date);
  const week = dailyWeek(info.week);
  const seed = 'd' + date;
  const head = `Week ${week.n} · ${DOW_KIND[info.dow]}`;
  const meta = {
    title: `${head} — ${DOW_RU[info.dow].toLowerCase()}, ${fmtLong(date)}`, level: 'C1', topic: 'Слова дня', round: 1, grammar_topics: [],
    daily: { date, week: week.n, dow: info.dow }, notes_title: 'Идиомы',
  };
  const allTexts = week.days.filter((d) => d.tx).map((d) => ({ text: `**${d.tx.t}.** ${starToBold(d.tx.p)}`, ru: '' }));
  let text = null, vocabulary, grammar_notes, sections;

  if (info.dow < 4) {
    const day = week.days[info.dow];
    const words = day.words;
    const idioms = day.idiom ? [day.idiom] : [];
    text = day.tx ? { title: day.tx.t, paragraphs: [{ text: starToBold(day.tx.p), ru: '' }] } : null;
    vocabulary = dailyVocab(words, idioms);
    grammar_notes = idiomNotes(idioms);
    meta.notes_title = 'Идиома дня';
    sections = [];
    const lex = [];
    if (day.tx && day.tx.s) {
      lex.push({
        id: 'A', type: 'gap_fill', title: 'Sample Sentences', box: words.map((w) => w.w),
        instruction: 'Прочитайте текст дня (слева) и вставьте новые слова. Иногда нужно изменить окончание: -s, -ed, -ing, -ly.',
        items: day.tx.s.map(parseSentence),
      });
    } else {
      lex.push(typeByDefinition('A', 'Перевод → слово', words.map((w) => ({ ...w, def: w.ru }))));
    }
    lex.push({
      id: 'B', type: 'matching', title: 'Definitions', instruction: 'Сопоставьте новые слова с определениями.',
      items: words.map((w) => ({ left: w.w, answer: defOf(w) })),
    });
    lex.push({
      id: 'C', type: 'multiple_choice', title: 'Перевод', instruction: 'Выберите русский перевод слова.',
      items: seededShuffle(words, seed + 'c').slice(0, 3).map((w, k) => {
        const others = seededShuffle(weekWords(week).filter((x) => x.w !== w.w), seed + k).slice(0, 2).map((x) => x.ru);
        return { question: w.w, options: seededShuffle([w.ru, ...others], seed + 'o' + k), answer: w.ru };
      }),
    });
    sections.push({ title: `New Words · ${words.map((w) => w.w).join(', ')}`, tasks: lex });
    if (day.idiom) {
      const otherIdioms = seededShuffle(Object.keys(window.EN_WORDS.weeks).flatMap((k) => weekIdioms(dailyWeek(+k))).filter((c) => c.w !== day.idiom.w), seed + 'i').slice(0, 2);
      sections.push({ title: "Today's Idiom", tasks: [{
        id: 'D', type: 'multiple_choice', title: day.idiom.w, instruction: 'Что значит идиома? Пример и значение — во вкладке «Идиома дня» слева.',
        items: [{ question: `«${day.idiom.w}» — это…`, options: seededShuffle([day.idiom.ru, ...otherIdioms.map((c) => c.ru)], seed + 'io'), answer: day.idiom.ru,
          explanation: [day.idiom.def, day.idiom.ex].filter(Boolean).join(' — Пример: ') }],
      }] });
    }
    const prev = earlierWords(info, 4, false);
    const tail = [];
    if (prev.length) tail.push(typeByDefinition('E', 'Повторение прошлых слов', prev));
    tail.push(ownSentences('F', seededShuffle(words, seed + 'f').slice(0, 2)));
    sections.push({ title: 'Повторение и практика', tasks: tail });
  } else {
    const words = weekWords(week);
    const idioms = weekIdioms(week);
    text = allTexts.length ? { title: `Week ${week.n}: тексты недели`, paragraphs: allTexts } : null;
    vocabulary = dailyVocab(words, idioms);
    grammar_notes = idiomNotes(idioms);
    const sentences = week.days.flatMap((d) => (d.tx && d.tx.s ? d.tx.s.map((s, k) => ({ ...parseSentence(s), word: d.words[k] })) : []));
    const half = seededShuffle(sentences, 'half' + week.n);
    if (info.dow === 4) {
      sections = [
        { title: `Review · Week ${week.n}`, tasks: matchingChunks('A', 'Review Words', 'Сопоставьте слова недели с определениями.', words.map((w) => ({ left: w.w, answer: defOf(w) })), 7, seed) },
        { title: 'Idioms', tasks: [{ id: 'B', type: 'matching', title: 'Review Idioms', instruction: 'Сопоставьте идиомы недели со значениями.', items: idioms.map((c) => ({ left: c.w, answer: c.def || c.ru })) }] },
        { title: 'Перевод', tasks: [typeByDefinition('C', 'Перевод → слово', seededShuffle(words, seed + 'r').slice(0, 6).map((w) => ({ ...w, def: w.ru })))] },
      ];
    } else if (info.dow === 5) {
      const pick = half.slice(0, 10);
      const pool = words.map((w) => w.w);
      sections = [
        { title: 'Sensible Sentences', tasks: [{
          id: 'A', type: 'multiple_choice', title: 'Sensible Sentences', instruction: 'Какое слово подходит по смыслу? (В предложении оно может стоять в другой форме.)',
          items: pick.map((s, k) => ({ question: s.text, options: seededShuffle([s.word.w, ...seededShuffle(pool.filter((x) => x !== s.word.w), seed + k).slice(0, 2)], seed + 'p' + k), answer: s.word.w,
            explanation: `Ответ в предложении: ${s.answers[0][0]}` })),
        }] },
        { title: 'Idioms in Context', tasks: [{
          id: 'B', type: 'multiple_choice', title: 'Idioms in Context', instruction: 'Какая идиома подходит к ситуации?',
          items: idioms.filter((c) => c.def).map((c, k) => ({ question: c.def, options: seededShuffle(idioms.map((x) => x.w), seed + 'q' + k), answer: c.w, explanation: c.ex || '' })),
        }] },
        { title: 'Spelling', tasks: [{
          id: 'C', type: 'gap_fill', title: 'Dictation', instruction: 'Прослушайте слово (▶) и напишите его.',
          items: seededShuffle(words, seed + 'd').slice(0, 5).map((w) => ({ audio: w.w, text: '___', answers: [[w.w]] })),
        }, typeByDefinition('D', 'Word by Definition', seededShuffle(words, seed + 'w').slice(0, 5))] },
      ];
    } else {
      const pick = half.slice(10, 20).length ? half.slice(10, 20) : half.slice(0, 10);
      const prev = earlierWords(info, 8, true);
      sections = [
        { title: 'Words in Context', tasks: [{
          id: 'A', type: 'gap_fill', title: 'Words in Context', box: [...new Set(pick.map((s) => s.word.w))],
          instruction: 'Вставьте слова недели (в нужной форме).', items: pick.map(({ text: t, answers }) => ({ text: t, answers })),
        }] },
        { title: prev.length ? 'Накопительное повторение' : 'Повторение недели', tasks: [
          typeByDefinition('B', prev.length ? 'Слова прошлых недель' : 'Слова недели', prev.length ? prev : seededShuffle(words, seed + 'b').slice(0, 8)),
          ownSentences('C', seededShuffle(words, seed + 'own').slice(0, 3)),
        ] },
      ];
    }
  }
  return { schema: 'workbook/v2', language: 'en', meta, text, review: null, vocabulary, grammar_notes, sections: sections.filter((s) => s.tasks.length) };
}

/* ---------- открытие страницы дня */
async function openDaily(date) {
  const today = todayStr();
  if (!date || date > today) {
    if (date && date > today) toast('Этот день ещё не наступил — показываю сегодняшний.');
    date = today;
  }
  if (date < DAILY_START) date = DAILY_START;
  const id = 'daily-' + date;
  let rec = store.get(id);
  const ver = DAILY_V + (hasBook() ? '-tasks1' : '');
  if (!rec || rec.v !== ver) {
    rec = { id, lang: 'en', daily: date, v: ver, created: nowIso(), parent_id: null, root_id: id, test: buildDailyTest(date) };
    DB.write('test:' + id, rec);
    if (!store.ids().includes(id)) DB.write('tests', [...store.ids(), id]);
  }
  await openTest(id);
}

function dailyHeader(date) {
  const info = dailyInfo(date);
  const today = todayStr();
  const monday = addDays(date, -info.dow);
  const best = {};
  for (const a of store.attempts()) if (String(a.test_id).startsWith('daily-')) best[a.test_id] = Math.max(best[a.test_id] ?? 0, a.pct || 0);
  const go = (d) => { location.hash = '#daily=' + d; };
  const strip = h('div', { class: 'day-strip' }, DOW_SHORT.map((s, k) => {
    const d = addDays(monday, k);
    const future = d > today;
    const pct = best['daily-' + d];
    return h('button', { class: 'day-pill' + (d === date ? ' on' : '') + (future ? ' future' : ''), disabled: future || d < DAILY_START, onclick: () => go(d) },
      h('b', null, s), h('span', null, (hasBook() ? BOOK_KIND : DOW_KIND)[k]), h('span', { class: 'pct ' + pctClass(pct) }, pct == null ? (future ? '🔒' : '·') : pct + '%'));
  }));
  const total = hasBook() ? bookWeekCount() : window.EN_WORDS.weeks.length;
  return h('div', { class: 'card daily-head' },
    h('div', { class: 'row', style: 'margin:0' },
      h('button', { class: 'btn sm', disabled: date <= DAILY_START, onclick: () => go(addDays(date, -1)) }, '‹ Вчера'),
      h('div', { style: 'flex:1;text-align:center' },
        h('b', null, `${DOW_RU[info.dow]}, ${fmtLong(date)}`),
        h('div', { class: 'small muted' }, `${hasBook() ? bookWeekTitle(info.week) + ` (${info.week + 1} из ${total})` : `Неделя ${info.week + 1} из ${total}`}${info.cycle ? ` (круг ${info.cycle + 1})` : ''} · ${hasBook() && info.dow >= 4 ? BOOK_DESC[info.dow] : info.dow < 4 ? `день ${info.dow + 1}: 5 новых слов + идиома` : info.dow === 4 ? 'Review: вся неделя' : info.dow === 5 ? 'практика по неделе' : 'Words in Context и повторение прошлых недель'}`)),
      date !== today ? h('button', { class: 'btn sm primary', onclick: () => go(today) }, 'Сегодня') : null,
      h('button', { class: 'btn sm', disabled: addDays(date, 1) > today, onclick: () => go(addDays(date, 1)) }, 'Завтра ›')),
    strip,
    info.dow >= 4 ? h('p', { class: 'small muted', style: 'margin:8px 0 0' }, 'Слева — все тексты, слова и идиомы этой недели (вкладки «Текст», «Словарь», «Идиомы»).') : null);
}

function dailyTutorPrompt(meta) {
  const d = meta.daily || {};
  return `Ты — мой личный репетитор английского. Я русскоговорящий, учу продвинутую лексику (уровень C1–C2) по 5 слов в день, сейчас неделя ${d.week || '?'}. Выше — результат сегодняшнего задания: мои ошибки (мой ответ и ключ) и мои собственные предложения с новыми словами.

Объясни как живой репетитор — по-русски, дружелюбно, без воды:
1. По каждой ошибке: правильный ответ → значение слова (по-английски и по-русски) и транскрипция → почему мой вариант не подходит; если я перепутал похожие слова — в чём разница → если в предложении нужна другая форма (-s, -ed, -ing, -ly), объясни почему → мнемоника или ассоциация, чтобы запомнить → 2 коротких примера с переводом → 2–3 частые коллокации.
2. Если ошибка в написании — покажи, где именно, и как не путать.
3. Мои предложения: оценка ✅ / ⚠️ / ❌, исправленный вариант, более естественная версия; скажи, уместен ли регистр слова (книжное, разговорное, формальное).
4. В конце: какие слова мне повторить и мини-тренировка — 5 новых предложений с пропусками на слова, где я ошибся. Ответы дай в самом конце под заголовком «Ответы».

JSON не нужен.`;
}
