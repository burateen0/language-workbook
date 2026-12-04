'use strict';
/* «Слова дня» из файла заданий english_workbooks/tasks.js (window.EN_TASKS).
   Файл делается из english_workbooks/tasks.json скриптом tools/tasks_to_js.py.
   Без этого файла «Слова дня» не строятся.

   Расписание недели (48 недель: 46 + бонусные A и B):
     Пн–Чт — Day 1–4: текст, 5 слов, идиома; Sample Sentences, Definitions, идиома, повторение, свои предложения;
     Пт — Day 5: Review (20 слов + 4 идиомы), Sensible Sentences;
     Сб — Wordsearch, дополнительные задания недели (Parts of Speech, Hapless Headlines…), Buried Words;
     Вс — повторение: Final Review Test и VOC/QUOTE по пройденным словам, Words in Context (недели 46 и B),
          The Lighter Touch, накопительное повторение. */

const hasBook = () => !!(window.EN_TASKS && Array.isArray(window.EN_TASKS.weeks));
const BOOK_KIND = ['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Review', 'Wordsearch', 'Повторение'];
const BOOK_DESC = ['', '', '', '', 'Review недели и Sensible Sentences', 'Wordsearch и задания недели', 'повторение пройденного'];

let _bk = null;
function book() {
  if (_bk) return _bk;
  const T = window.EN_TASKS;
  const weeks = [...T.weeks, ...(T.bonus_weeks || [])];
  const ru = new Map();
  for (const wk of (window.EN_WORDS || { weeks: [] }).weeks) {
    for (const str of wk) for (const c of parseDayStr(str, 'x')) ru.set(c.w.replace(/\(.*?\)/g, '').trim().toLowerCase(), c.ru);
  }
  const quotes = new Map((T.word_index || []).map((w) => [w.word.toLowerCase(), w.panorama_quotes || []]));
  const weekNo = new Map(weeks.map((w, i) => [String(w.week), i])); // '1' → 0, 'A' → 46
  _bk = { T, weeks, ru, quotes, weekNo };
  return _bk;
}
const bookWeekCount = () => book().weeks.length;
const ruOf = (w) => book().ru.get(String(w).toLowerCase()) || '';
const capWords = (s) => String(s).toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const blank = (s) => String(s).replace(/_{3,}/g, '_____');

/* слова и идиомы недели в удобном виде */
function bookLessons(wi) {
  const wk = book().weeks[wi];
  return wk.days.filter((d) => d.type === 'lesson').map((d) => ({
    ...d,
    words: (d.new_words || []).map((w) => ({ w: w.word, r: w.pronunciation || '', def: w.definition || '', ru: ruOf(w.word) })),
  }));
}
const bookWeekTitle = (wi) => { const wk = book().weeks[wi]; return wk.type === 'bonus' ? `Bonus Week ${wk.week}` : `Week ${wk.week}`; };

function bookVocab(words, idioms) {
  return [
    ...words.map((w) => {
      const q = (book().quotes.get(w.w.toLowerCase()) || [])[0];
      return { word: w.w, ipa: w.r, ru: w.ru || w.def, example: [w.ru ? w.def : '', q ? `${q.quote} — ${q.source}` : ''].filter(Boolean).join(' · '), example_ru: '' };
    }),
    ...idioms.map((c) => ({ word: c.phrase, ru: ruOf(c.phrase) || c.meaning, pos: 'идиома', example: [ruOf(c.phrase) ? c.meaning : '', c.example].filter(Boolean).join(' — '), example_ru: '' })),
  ];
}
const bookIdiomNotes = (idioms) => idioms.map((c) => ({ title: c.phrase, explanation: c.meaning + (ruOf(c.phrase) ? ` — ${ruOf(c.phrase)}` : ''), examples: c.example ? [c.example] : [] }));

/* выделить слова урока в тексте */
function markWords(text, forms) {
  let t = String(text);
  for (const f of [...forms].sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`(^|[^\\p{L}*])(${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=[^\\p{L}]|$)`, 'giu'), '$1**$2**');
  }
  return t;
}
const paras = (s) => String(s).split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);

/* пройденные слова до недели wi включительно (до дня dayIdx в этой неделе) */
function learnedWords(wi, dayIdx = 4) {
  const out = [];
  for (let k = 0; k <= wi; k++) bookLessons(k).forEach((d, di) => { if (k < wi || di < dayIdx) out.push(...d.words); });
  return out;
}
function byDefinition(id, title, words) {
  return {
    id, type: 'gap_fill', title, instruction: 'Напишите слово по определению.',
    items: words.map((w) => ({ text: `${w.def}${w.ru ? ` (${w.ru})` : ''} → _____`, answers: [[w.w]] })),
  };
}
function bookOwnSentences(id, words) {
  return {
    id, type: 'open', title: 'Your Sentences · свои предложения',
    instruction: 'Составьте по одному своему предложению с каждым словом. Их разберёт ИИ-репетитор (кнопка «Скопировать отчёт» после проверки).',
    items: words.map((w) => ({ text: `Write a sentence with **${w.w}**${w.ru ? ` (${w.ru})` : ''}.`, answers: [] })),
  };
}

/* ---------- конвертеры заданий tasks.json → движок */
const optText = (ex, letter) => ((ex.options || []).find((o) => o.letter === letter) || {}).text || '';
function exSampleSentences(id, ex) {
  return {
    id, type: 'gap_fill', title: 'Sample Sentences', box: ex.word_bank || [],
    instruction: `${ex.instructions || ''} · Вставьте новые слова (иногда нужно изменить окончание).`,
    items: ex.items.map((it) => ({ text: blank(it.text), answers: [it.accepted_answers && it.accepted_answers.length ? it.accepted_answers : [it.answer]] })),
  };
}
function exMatching(id, ex, title, leftKey = 'text') {
  return {
    id, type: 'matching', title: title || ex.category, instruction: ex.instructions || '',
    items: ex.items.map((it) => ({ left: it[leftKey] ?? it.word ?? it.text, answer: it.answer_text || optText(ex, it.answer) })),
    extra: (ex.options || []).map((o) => o.text),
  };
}
function exReview(ex) {
  const words = ex.items.filter((it) => it.kind !== 'idiom');
  const idioms = ex.items.filter((it) => it.kind === 'idiom');
  const mk = (id, title, items) => ({
    id, type: 'matching', title, instruction: id === 'A' ? ex.instructions.replace(/\s*\*?Reminder:.*$/, '') : 'Match the idioms with their meanings.',
    items: items.map((it) => ({ left: it.word, answer: it.answer_text || optText(ex, it.answer) })),
  });
  return [mk('A', 'Review · Words', words), idioms.length ? mk('B', 'Review · Idioms', idioms) : null].filter(Boolean);
}
function exSensible(id, ex) {
  return {
    id, type: 'multiple_choice', title: `Sensible Sentences${ex.source_weeks ? ` · ${ex.source_weeks}` : ''}`, instruction: ex.instructions || '',
    items: ex.items.map((it) => ({
      question: it.format === 'yes_no' ? `${it.text} — Does this sentence make sense?` : it.text.replace(/\(_{3,}\)/, '(_____)'),
      options: it.choices, answer: it.answer,
    })),
  };
}
function exWordsearch(id, ex, box) {
  const ans = new Map(ex.blanks.map((b) => [String(b.n), b]));
  const items = paras(ex.story).map((p) => {
    const answers = [];
    const text = p.replace(/\[(\d+)\]_{3,}/g, (m, n) => {
      const b = ans.get(n) || {};
      answers.push(b.accepted_answers && b.accepted_answers.length ? b.accepted_answers : [b.answer || '']);
      return `_____ (day ${b.clue_day || '?'})`;
    });
    return { text, answers };
  });
  // абзацы без пропусков приклеиваем к соседним, чтобы не было пустых пунктов
  const merged = [];
  for (const it of items) {
    if (!it.answers.length && merged.length) merged[merged.length - 1].text += '\n\n' + it.text;
    else if (merged.length && !merged[merged.length - 1].answers.length) { merged[merged.length - 1].text += '\n\n' + it.text; merged[merged.length - 1].answers = it.answers; }
    else merged.push(it);
  }
  return {
    id, type: 'gap_fill', title: `${ex.name || 'Wordsearch'}: ${ex.title || ''}`, box,
    instruction: `${ex.instructions || ''} · В скобках — день недели, из которого слово.`,
    items: merged.map((it) => ({ text: it.text.replace(/\n\n/g, ' ¶ '), answers: it.answers })),
  };
}
function exExtra(id, ex) {
  const title = `${ex.category}${ex.source_weeks ? ` · ${ex.source_weeks}` : ''}`;
  if (ex.category === 'Sensible Sentences') return [exSensible(id, ex)];
  if (ex.type === 'matching') return [exMatching(id, ex, title)];
  if (ex.category === 'Selecting Antonyms') {
    return [{ id, type: 'multiple_choice', title, instruction: ex.instructions || '', items: ex.items.map((it) => ({ question: `**${it.word}** — antonym:`, options: it.choices, answer: it.answer })) }];
  }
  if (ex.category === 'Sentence Completions' || (ex.type === 'multiple_choice' && ex.items[0] && ex.items[0].options)) {
    return [{ id, type: 'multiple_choice', title, instruction: ex.instructions || '',
      items: ex.items.map((it) => ({ question: blank(it.text || it.word || ''), options: it.options.map((o) => o.text), answer: it.answer_text || optText(it, it.answer) })) }];
  }
  if (ex.type === 'select_multiple') {
    const right = ex.items.filter((it) => it.correct);
    return [
      { id, type: 'multiple_choice', title, instruction: `${ex.instructions.replace(/\s*Then compose.*$/, '')} · Может ли слово быть разными частями речи?`,
        items: ex.items.map((it) => ({ question: `**${it.word}**`, options: ['yes', 'no'], answer: it.correct ? 'yes' : 'no' })) },
      { id: id + '2', type: 'open', title: `${ex.category}: sentences`, instruction: 'Compose sentences using each word both ways · по два предложения с каждым словом (разные части речи). Проверит ИИ-репетитор.',
        items: right.map((it) => ({ text: `**${it.word}** — two sentences, two parts of speech.`, answers: [] })) },
    ];
  }
  return [];
}
function exBuried(id, items) {
  const S = book().T.supplements.buried_words;
  return {
    id, type: 'gap_fill', title: 'Buried Words', instruction: `${S.instructions} · Сначала слово недели по определению, затем «спрятанное» в нём слово.`,
    items: items.map((it) => ({ text: `${it.review_word_definition} → _____ ; inside it: ${it.buried_word_definition} → _____`, answers: [[it.review_word], [it.buried_word]] })),
  };
}
function exFinalReview(id, items) {
  const S = book().T.supplements.final_review_test;
  return {
    id, type: 'multiple_choice', title: 'Final Review Test · пройденные слова', instruction: S.instructions.split('. ').slice(0, 2).join('. ') + '.',
    items: items.map((it) => ({ question: `**${it.word}**`, options: it.options.map((o) => o.text), answer: it.answer_text || optText(it, it.answer) })),
  };
}
function exVocQuote(id, items) {
  const S = book().T.supplements.voc_quote;
  return {
    id, type: 'multiple_choice', title: 'VOC/QUOTE', instruction: S.instructions,
    items: items.map((it) => ({ question: `${blank(it.quote)} — ${it.author}`, options: it.options.map((o) => o.text), answer: it.answer_text || optText(it, it.answer) })),
  };
}
function exWordsInContext(id, pi) {
  const S = book().T.supplements.words_in_context;
  const passage = S.passages[pi];
  const sentences = passage.match(/[^.!?]+[.!?]+["”’)]*\s*|[^.!?]+$/g) || [passage];
  const nums = (passage.match(/\[(\d+)\]/g) || []).map((x) => x.slice(1, -1));
  const byN = new Map(S.items.map((it) => [String(it.n), it]));
  return {
    id, type: 'multiple_choice', title: `Words in Context · ${pi + 1}`, instruction: `${S.instructions} · Весь текст — во вкладке «Текст» слева.`,
    items: nums.filter((n) => byN.has(n)).map((n) => {
      const it = byN.get(n);
      const s = sentences.find((x) => x.includes(`[${n}]`)) || '';
      return { question: s.trim().replace(new RegExp(`\\[${n}\\]_{3,}`), `**(${n}) _____**`).replace(/\[\d+\]_{3,}/g, '…'),
        options: it.options.map((o) => o.text), answer: it.answer_text || optText(it, it.answer) };
    }),
  };
}

/* ---------- сборка страницы дня */
function buildBookTest(date) {
  const info = dailyInfo(date);
  const wi = info.week;
  const wk = book().weeks[wi];
  const lessons = bookLessons(wi);
  const words = lessons.flatMap((d) => d.words);
  const idioms = lessons.map((d) => d.idiom).filter(Boolean);
  const seed = 'b' + date;
  const head = `${bookWeekTitle(wi)} · ${BOOK_KIND[info.dow]}`;
  const meta = {
    title: `${head} — ${DOW_RU[info.dow].toLowerCase()}, ${fmtLong(date)}`, level: 'C1', topic: 'Слова дня', round: 1, grammar_topics: [],
    daily: { date, week: wi + 1, dow: info.dow }, notes_title: 'Идиомы',
  };
  const review = wk.days.find((d) => d.type === 'review') || { exercises: [] };
  const allTexts = lessons.map((d) => ({ text: `**${capWords(d.title)}.** ${markWords(d.passage, d.highlighted_in_passage || d.words.map((w) => w.w))}`, ru: '' }));
  let text, vocabulary, grammar_notes, sections;

  if (info.dow < 4) {
    const day = lessons[info.dow];
    text = { title: capWords(day.title), paragraphs: paras(day.passage).map((p) => ({ text: markWords(p, day.highlighted_in_passage || day.words.map((w) => w.w)), ru: '' })) };
    const dIdioms = day.idiom ? [day.idiom] : [];
    vocabulary = bookVocab(day.words, dIdioms);
    grammar_notes = bookIdiomNotes(dIdioms);
    meta.notes_title = 'Идиома дня';
    const ex = (cat) => (day.exercises || []).find((e) => e.category === cat);
    const lex = [];
    if (ex('Sample Sentences')) lex.push(exSampleSentences('A', ex('Sample Sentences')));
    if (ex('Definitions')) lex.push(exMatching('B', ex('Definitions'), 'Definitions', 'word'));
    sections = [{ title: `New Words · ${day.words.map((w) => w.w).join(', ')}`, tasks: lex }];
    if (day.idiom) {
      const others = seededShuffle((book().T.idiom_index || []).filter((c) => c.phrase !== day.idiom.phrase), seed + 'i').slice(0, 3).map((c) => c.meaning);
      sections.push({ title: "Today's Idiom", tasks: [{
        id: 'C', type: 'multiple_choice', title: day.idiom.phrase, instruction: 'Что значит идиома? Пример — во вкладке «Идиома дня» слева.',
        items: [{ question: `«${day.idiom.phrase}» means…`, options: seededShuffle([day.idiom.meaning, ...others], seed + 'io'), answer: day.idiom.meaning, explanation: day.idiom.example || '' }],
      }] });
    }
    const prev = seededShuffle(learnedWords(wi, info.dow).slice(-40), seed + 'p').slice(0, 4);
    const tail = [];
    if (prev.length) tail.push(byDefinition('D', 'Повторение прошлых слов', prev));
    tail.push(bookOwnSentences('E', seededShuffle(day.words, seed + 'f').slice(0, 2)));
    sections.push({ title: 'Повторение и практика', tasks: tail });
  } else if (info.dow === 4) {
    text = { title: `${bookWeekTitle(wi)}: тексты недели`, paragraphs: allTexts };
    vocabulary = bookVocab(words, idioms);
    grammar_notes = bookIdiomNotes(idioms);
    const rv = review.exercises.find((e) => e.category === 'Review');
    const ss = review.exercises.find((e) => e.category === 'Sensible Sentences');
    sections = [
      rv ? { title: `Review · ${bookWeekTitle(wi)}`, tasks: exReview(rv) } : null,
      ss ? { title: 'Sensible Sentences', tasks: [exSensible('C', ss)] } : null,
    ].filter(Boolean);
    if (!sections.length) sections = [{ title: 'Review', tasks: [byDefinition('A', 'Слова недели', words)] }];
  } else if (info.dow === 5) {
    text = { title: `${bookWeekTitle(wi)}: тексты недели`, paragraphs: allTexts };
    vocabulary = bookVocab(words, idioms);
    grammar_notes = bookIdiomNotes(idioms);
    sections = [];
    const ws = review.exercises.find((e) => e.category === 'Wordsearch');
    if (ws) sections.push({ title: `Wordsearch · ${ws.title || ''}`, tasks: [exWordsearch('A', ws, words.map((w) => w.w))] });
    const extra = review.exercises.filter((e) => !['Review', 'Sensible Sentences', 'Wordsearch'].includes(e.category));
    const ids = 'BCDEFG';
    const extraTasks = extra.flatMap((e, k) => exExtra(ids[k] || 'X' + k, e));
    if (extraTasks.length) sections.push({ title: 'Задания недели', tasks: extraTasks });
    const buried = (book().T.supplements.buried_words.items || []).filter((it) => String(it.week) === String(wk.week));
    if (buried.length) sections.push({ title: 'Buried Words', tasks: [exBuried('H', buried)] });
    if (!sections.length) sections.push({ title: 'Практика', tasks: [byDefinition('A', 'Слова недели', seededShuffle(words, seed).slice(0, 8))] });
  } else {
    const learned = learnedWords(wi);
    const set = new Set(learned.map((w) => w.w.toLowerCase()));
    const stemHit = (s) => { s = String(s).toLowerCase(); return learned.some((w) => { const x = w.w.toLowerCase(); return s === x || (x.length > 4 && s.startsWith(x.slice(0, -2))); }); };
    const sup = book().T.supplements;
    const thisWeek = new Set(words.map((w) => w.w.toLowerCase()));
    const jokes = (sup.lighter_touch_100.items || []).filter((j) => (j.vocabulary_words || []).length && j.vocabulary_words.every((v) => stemHit(v)));
    const jokesPick = [...jokes.filter((j) => j.vocabulary_words.some((v) => thisWeek.has(v.toLowerCase()))), ...seededShuffle(jokes, seed + 'j')]
      .filter((j, i, a) => a.indexOf(j) === i).slice(0, 6);
    const wic = String(wk.week) === '46' ? 0 : String(wk.week) === 'B' ? 1 : -1;
    const paragraphs = [];
    if (wic >= 0) paragraphs.push({ text: `**Words in Context ${wic + 1}.** ${sup.words_in_context.passages[wic]}`, ru: '' });
    paragraphs.push(...jokesPick.map((j) => ({ text: '😄 ' + markWords(j.text, j.vocabulary_words || []), ru: '' })));
    text = paragraphs.length ? { title: wic >= 0 ? 'Words in Context · The Lighter Touch' : 'The Lighter Touch', paragraphs } : null;
    vocabulary = bookVocab(words, idioms);
    grammar_notes = bookIdiomNotes(idioms);
    sections = [];
    const frt = (sup.final_review_test.items || []).filter((it) => set.has(String(it.word).toLowerCase()));
    if (frt.length) sections.push({ title: 'Final Review Test', tasks: [exFinalReview('A', seededShuffle(frt, seed + 'f').slice(0, 10))] });
    const vq = (sup.voc_quote.items || []).filter((it) => stemHit(it.answer_text || optText(it, it.answer)));
    if (vq.length) sections.push({ title: 'VOC/QUOTE', tasks: [exVocQuote('B', seededShuffle(vq, seed + 'v').slice(0, 5))] });
    if (wic >= 0) sections.push({ title: 'Words in Context', tasks: [exWordsInContext('C', wic)] });
    const older = learned.filter((w) => !thisWeek.has(w.w.toLowerCase()));
    sections.push({ title: older.length ? 'Накопительное повторение' : 'Повторение недели', tasks: [
      byDefinition('D', older.length ? 'Слова прошлых недель' : 'Слова недели', seededShuffle(older.length ? older : words, seed + 'd').slice(0, 8)),
      bookOwnSentences('E', seededShuffle(words, seed + 'own').slice(0, 3)),
    ] });
  }
  return { schema: 'workbook/v2', language: 'en', meta, text, review: null, vocabulary, grammar_notes, sections: sections.filter((s) => s.tasks.length) };
}
