'use strict';
/* Локальное хранилище вместо сервера: тесты, попытки и банк ошибок живут в localStorage этого браузера.
   Если localStorage недоступен (приватный режим) — работаем в памяти до закрытия вкладки.
   Совместимо с данными первой (только английской) версии сайта: записи без языка считаются английскими. */

const DB_PREFIX = 'ewb:db:';
const DB = (() => {
  let mem = null;
  try {
    const k = DB_PREFIX + '__probe';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
  } catch {
    mem = new Map();
  }
  return {
    persistent: !mem,
    read(key, def) {
      try {
        const v = mem ? mem.get(key) : localStorage.getItem(DB_PREFIX + key);
        return v == null ? def : JSON.parse(v);
      } catch { return def; }
    },
    write(key, val) {
      const s = JSON.stringify(val);
      if (mem) { mem.set(key, s); return; }
      try { localStorage.setItem(DB_PREFIX + key, s); } catch {
        throw new Error('Хранилище браузера переполнено. Скачайте резервную копию и удалите старые тесты.');
      }
    },
    remove(key) {
      if (mem) mem.delete(key);
      else try { localStorage.removeItem(DB_PREFIX + key); } catch { /* ignore */ }
    },
  };
})();

function newTestId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const rnd = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${rnd}`;
}
const nowIso = () => new Date().toISOString().slice(0, 19);
const langOf = (x) => (x && x.lang) || 'en';

const store = {
  ids: () => DB.read('tests', []),
  get: (id) => DB.read('test:' + id, null),
  attempts: () => DB.read('attempts', []),
  bank: () => DB.read('bank', []),

  saveTest(test, parentId, lang) {
    const id = newTestId();
    let rootId = id;
    const parent = parentId ? store.get(parentId) : null;
    if (parent) rootId = parent.root_id || parent.id;
    const rec = { id, lang: lang || (parent && langOf(parent)) || 'en', created: nowIso(), parent_id: parent ? parentId : null, root_id: rootId, test };
    DB.write('test:' + id, rec);
    DB.write('tests', [...store.ids(), id]);
    return id;
  },

  deleteTest(id) {
    if (!store.get(id)) return false;
    DB.remove('test:' + id);
    DB.write('tests', store.ids().filter((x) => x !== id));
    DB.write('attempts', store.attempts().filter((a) => a.test_id !== id));
    return true;
  },

  addAttempt(a) {
    a.date = nowIso();
    a.lang = a.lang || 'en';
    DB.write('attempts', [...store.attempts(), a]);
    if (a.mistakes && a.mistakes.length) {
      const bank = store.bank();
      for (const m of a.mistakes) bank.push({ ...m, lang: a.lang, date: a.date, test_id: a.test_id, test_title: a.title });
      DB.write('bank', bank.slice(-800));
    }
  },

  listTests(lang) {
    const byTest = {};
    for (const a of store.attempts()) (byTest[a.test_id] = byTest[a.test_id] || []).push(a);
    return store.ids().map(store.get).filter((r) => r && langOf(r) === lang && !r.daily).map((rec) => {
      const meta = (rec.test && rec.test.meta) || {};
      const pcts = (byTest[rec.id] || []).map((t) => t.pct || 0);
      return {
        id: rec.id, created: rec.created, parent_id: rec.parent_id, root_id: rec.root_id || rec.id,
        title: meta.title || 'Без названия', level: meta.level || '', round: meta.round || 1,
        grammar_topics: meta.grammar_topics || [],
        attempts: pcts.length, best_pct: pcts.length ? Math.max(...pcts) : null, last_pct: pcts.length ? pcts.at(-1) : null,
      };
    });
  },

  langCounts() {
    const c = {};
    for (const id of store.ids()) { const r = store.get(id); if (r && !r.daily) c[langOf(r)] = (c[langOf(r)] || 0) + 1; }
    return c;
  },

  init(lang) {
    const tests = store.listTests(lang);
    const done = [];
    for (const t of [...tests].sort((a, b) => (b.created || '').localeCompare(a.created || ''))) {
      for (const g of t.grammar_topics) if (!done.includes(g)) done.push(g);
    }
    const attempts = store.attempts().filter((a) => langOf(a) === lang);
    return {
      prompts: window.PROMPTS,
      tests,
      counts: store.langCounts(),
      done_topics: done.slice(0, 15),
      bank_count: store.bank().filter((m) => langOf(m) === lang).length,
      stats: {
        attempts: attempts.length,
        avg_pct: attempts.length ? Math.round(attempts.reduce((s, a) => s + (a.pct || 0), 0) / attempts.length) : null,
        minutes: Math.round(attempts.reduce((s, a) => s + (a.seconds || 0), 0) / 60),
      },
    };
  },

  exportAll() {
    return {
      format: 'language-workbook-backup', version: 2, exported: nowIso(),
      tests: store.ids().map(store.get).filter(Boolean),
      attempts: store.attempts(),
      bank: store.bank(),
      cards: { decks: DB.read('cards:decks', []), srs: DB.read('cards:srs', {}), plans: DB.read('cards:plans', {}) },
      en_book: DB.read('en_book', null),
    };
  },

  importAll(data) {
    if (!data || !['language-workbook-backup', 'english-workbook-backup'].includes(data.format)) {
      throw new Error('Это не файл резервной копии Language Workbook.');
    }
    const ids = store.ids();
    let added = 0;
    for (const rec of data.tests || []) {
      if (!rec || !rec.id || ids.includes(rec.id)) continue;
      DB.write('test:' + rec.id, rec);
      ids.push(rec.id);
      added++;
    }
    DB.write('tests', ids);
    const key = (a) => `${a.test_id}|${a.date}`;
    const have = new Set(store.attempts().map(key));
    DB.write('attempts', [...store.attempts(), ...(data.attempts || []).filter((a) => !have.has(key(a)))]);
    const bkey = (m) => `${m.test_id}|${m.date}|${m.context}|${m.user}`;
    const hb = new Set(store.bank().map(bkey));
    DB.write('bank', [...store.bank(), ...(data.bank || []).filter((m) => !hb.has(bkey(m)))].slice(-800));
    if (data.cards) {
      const decks = DB.read('cards:decks', []);
      const dids = new Set(decks.map((d) => d.id));
      for (const d of data.cards.decks || []) if (d && d.id && !dids.has(d.id)) decks.push(d);
      DB.write('cards:decks', decks);
      const srs = DB.read('cards:srs', {});
      for (const [id, r] of Object.entries(data.cards.srs || {})) if (!srs[id] || (r.last || '') > (srs[id].last || '')) srs[id] = r;
      DB.write('cards:srs', srs);
      const plans = DB.read('cards:plans', {});
      for (const [id, pl] of Object.entries(data.cards.plans || {})) if (!plans[id] || (pl.step || 0) > (plans[id].step || 0)) plans[id] = pl;
      DB.write('cards:plans', plans);
    }
    if (data.en_book && data.en_book.weeks && !DB.read('en_book', null)) DB.write('en_book', data.en_book);
    return added;
  },

  wipe() {
    for (const id of store.ids()) DB.remove('test:' + id);
    ['tests', 'attempts', 'bank', 'cards:decks', 'cards:srs', 'cards:plans', 'en_book'].forEach(DB.remove);
  },
};

/** Интерфейс в стиле сервера: api('/api/...', body?) */
async function localApi(path, body) {
  const url = new URL(path, location.href);
  const p = url.pathname.replace(/^.*\/api\//, '/api/');
  const lang = url.searchParams.get('lang') || (body && body.lang) || 'en';
  switch (p) {
    case '/api/init': return store.init(lang);
    case '/api/test':
      if (body === undefined) {
        const rec = store.get(url.searchParams.get('id') || '');
        if (!rec) throw new Error('Тест не найден в этом браузере. Возможно, он был создан на другом устройстве — перенесите его через резервную копию.');
        return { ...rec, lang: langOf(rec) };
      }
      if (!body.test || typeof body.test !== 'object') throw new Error('test must be an object');
      return { id: store.saveTest(body.test, body.parent_id, body.lang) };
    case '/api/test/delete': return { ok: store.deleteTest(body.id) };
    case '/api/attempt': store.addAttempt(body); return { ok: true };
    case '/api/bank': return store.bank().filter((m) => langOf(m) === lang);
    case '/api/bank/clear': DB.write('bank', store.bank().filter((m) => langOf(m) !== lang)); return { ok: true };
    default: throw new Error('unknown endpoint ' + p);
  }
}
