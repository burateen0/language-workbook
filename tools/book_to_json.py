"""Converts your own PDF of the vocabulary book into a JSON file for the «Слова дня» tab.

The JSON holds the book's texts and exercises, so it is for personal use only:
it is NOT committed to the repo (see .gitignore). Load it on the site once:
«Слова дня» → «📖 Загрузить учебник».

Usage:  python tools/book_to_json.py english_workbooks/1100_Words.pdf english_workbooks/en_book.json
Requires PyMuPDF (pip install pymupdf).
"""
import json, re, sys, time

try:
    import pymupdf as fitz
except ImportError:
    import fitz

DASH = '—'


def clean(s):
    s = s.replace(' ', ' ').replace('’', "'").replace('‘', "'").replace('“', '"').replace('”', '"')
    return s


def join_lines(lines):
    out = ''
    for l in lines:
        l = l.strip()
        if not l:
            continue
        if not out:
            out = l
        elif out.endswith('-') and not out.endswith(' -'):
            out += l
        else:
            out += ' ' + l
    return re.sub(r'\s+', ' ', out).strip()


def drop_notes(lines):
    """Removes '(*word—click here)' cross-reference notes (they may span several lines)."""
    out, skip = [], False
    for l in lines:
        s = l.strip()
        if s.startswith('(*'):
            skip = not s.endswith(')')
            continue
        if skip:
            skip = not s.endswith(')')
            continue
        out.append(l)
    return out


def unstar(s):
    return re.sub(r'(\w)\*', r'\1', s).replace('*', '')


def mark_words(p, words):
    """Wraps the first occurrence of each new word (any form) in *…* for highlighting."""
    for w in words:
        base = re.sub(r'\(.*?\)', '', w).strip().lower().replace('é', 'e')
        stem = base[:max(4, len(base) - 2)] if len(base) > 5 else base
        rx = re.compile(r'(?<![\w*])(' + re.escape(stem).replace('e', '[eé]') + r"[\w'-]*)", re.I)
        m = rx.search(p)
        if not m and ' ' in base:
            m = re.search(re.escape(base), p, re.I)
        if m:
            p = p[:m.start()] + '*' + m.group(0) + '*' + p[m.end():]
    return p


def numbered(text, first, last):
    """'1.foo 2.bar' → {1: 'foo', 2: 'bar'} (only numbers in [first,last], in order)."""
    res, pos = {}, 0
    marks = []
    for n in range(first, last + 1):
        m = re.compile(r'(?:^|\s)' + str(n) + r'\.\s*').search(text, pos)
        if not m:
            break
        marks.append((n, m.start(), m.end()))
        pos = m.end()
    for k, (n, s, e) in enumerate(marks):
        end = marks[k + 1][1] if k + 1 < len(marks) else len(text)
        res[n] = text[e:end].strip()
    return res


# ---------------------------------------------------------------- answer key
def parse_key(key_text):
    weeks = {}
    parts = re.split(r'\n\s*WEEK (\d+)\n', key_text)
    for i in range(1, len(parts), 2):
        w, body = int(parts[i]), ' '.join(parts[i + 1].split())
        wk = {'days': {}}
        for d in range(1, 5):
            m = re.search(r'Day %d (.*?)(?=Day %d|$)' % (d, d + 1), body)
            if m:
                wk['days'][d] = numbered(m.group(1), 1, 10)
        m = re.search(r'REVIEW (.*?)(?=[A-Z]{4,}|$)', body)
        if m:
            wk['review'] = numbered(m.group(1), 1, 24)
        m = re.search(r'SENSIBLE SENTENCES\? (.*?)(?=[A-Z]{4,}|$)', body)
        if m:
            wk['sensible'] = numbered(m.group(1), 1, 20)
        m = re.search(r'WORDSEARCH \d+ (.*?)(?=[A-Z]{4,}|$)', body)
        if m:
            wk['ws'] = numbered(m.group(1), 1, 5)
        weeks[w] = wk
    return weeks


# ---------------------------------------------------------------- days 1–4
def parse_day(block, key):
    lines = drop_notes(block.split('\n'))
    title = ' '.join(x[:1].upper() + x[1:].lower() for x in lines[1].strip().split())
    i = next(k for k, l in enumerate(lines) if l.startswith('Sample Sentences'))
    j = next(k for k, l in enumerate(lines) if l.startswith('Definitions'))
    t = next(k for k, l in enumerate(lines) if l.startswith('TODAY'))
    passage = unstar(join_lines(lines[2:i]))
    sample = join_lines(lines[i:j])
    sample = sample[sample.find('1.'):] if '1.' in sample else sample
    sents = numbered(sample, 1, 5)
    # definitions: '6.word' then 'a. text'
    words, defs, cur = [], {}, None
    for l in lines[j + 1:t]:
        s = l.strip()
        if not s:
            continue
        m = re.match(r'^(\d+)\.\s*(.+)$', s)
        if m and 6 <= int(m.group(1)) <= 10:
            words.append(re.sub(r'\s*\((?:n|v|adj|adv)\.\)\s*$', '', m.group(2)).strip())
            cur = None
            continue
        m = re.match(r'^([a-e])\.\s+(.*)$', s)
        if m:
            cur = m.group(1)
            defs[cur] = m.group(2).strip()
            continue
        if re.fullmatch(r'\((?:n|v|adj|adv)\.\)', s):
            continue
        if cur:
            defs[cur] += ' ' + s
    idiom_lines = [l for l in lines[t + 1:] if l.strip()]
    idiom_txt = join_lines(idiom_lines)
    name, _, rest = idiom_txt.partition(DASH)
    # meaning ends where the example sentence starts (the first capital after the meaning)
    m = re.match(r'(.+?[a-z,;)"\'])\s+([A-Z"].*)$', rest)
    if not m:
        m = re.match(r'(.+?[a-z][.*])\s+([A-Z"].*)$', rest)
    meaning, example = (m.group(1), m.group(2)) if m else (rest, '')
    meaning = meaning.rstrip('*').rstrip('.') if m else meaning
    s_out = []
    for n in range(1, 6):
        txt = re.sub(r'_{3,}', '___', sents.get(n, '')).replace(' ___ .', ' ___.')
        txt = unstar(txt)
        ans = key['days'].get(n, '') if isinstance(key.get('days'), dict) else ''
        alts = [a.strip() for a in re.split(r'\s+or\s+', ans) if a.strip()]
        s_out.append(txt + '=' + '/'.join(alts))
    d_out = [' '.join(defs.get(key['days'].get(n, '').strip(), '').split()) for n in range(6, 11)]
    return {'t': title, 'p': passage, 's': s_out, 'd': d_out, 'i': [meaning.strip(), example.strip()], '_words': words, '_idiom': name.strip()}


# ---------------------------------------------------------------- day 5
def parse_review(block, key):
    a = block.find('REVIEW WORDS')
    b = block.find('Make a record')
    lines = [l.strip() for l in block[a:b].split('\n') if l.strip()]
    left, right, cur = {}, {}, None
    for s in lines:
        if s.startswith(('REVIEW WORDS', 'DEFINITIONS', 'IDIOMS')):
            continue
        m = re.match(r'^(\d+)\.\s*(.+?)(?:\s+([a-x])\.)?$', s)
        if m:
            left[int(m.group(1))] = re.sub(r'\s*\((?:n|v|adj|adv)\.\)$', '', m.group(2).strip())
            cur = None
            if m.group(3):
                cur = m.group(3)
                right[cur] = ''
            continue
        m = re.match(r'^([a-x])\.\s*(.*)$', s)
        if m:
            cur = m.group(1)
            right[cur] = m.group(2).strip()
            continue
        if cur:
            right[cur] = (right[cur] + ' ' + s).strip()
    key = {n: v.split(',')[0].strip() for n, v in key.items()}
    for lo, hi, letters in ((1, 20, 'abcdefghijklmnopqrst'), (21, 24, 'uvwx')):
        used = [key.get(n, '').strip() for n in range(lo, hi + 1)]
        free = [c for c in letters if c not in used]
        miss = [n for n in range(lo, hi + 1) if used[n - lo] not in letters or used.count(used[n - lo]) > 1]
        if len(free) == 1 and len(miss) == 1:
            key[miss[0]] = free[0]
    words, idioms = [], []
    for n in sorted(left):
        ans = right.get(key.get(n, '').strip(), '')
        if not ans:
            continue
        (words if n <= 20 else idioms).append([left[n], ' '.join(ans.split())])
    return {'words': words, 'idioms': idioms}


def parse_sensible(block, key):
    a = block.find('SENSIBLE SENTENCES?')
    if a < 0 or not key:
        return []
    m = re.compile(r"\n\s*[A-Z][A-Z0-9 ?!'-]{6,}\s*\n").search(block, a + 20)
    b = m.start() if m else len(block)
    body = join_lines(block[a:b].split('\n')[1:])
    items = numbered(body, 1, 20)
    out = []
    for n, q in items.items():
        q = re.sub(r'\s*Do these sentences make sense\?.*$', '', q).strip()
        ans = key.get(n, '').strip()
        m = re.search(r'\(([^()]+?),\s*([^()]+?)\)', q)
        if m and ans:
            opts = [m.group(1).strip(), m.group(2).strip()]
            out.append({'q': q[:m.start()] + '___' + q[m.end():], 'options': opts, 'answer': ans if ans in opts else opts[0] if ans.startswith(opts[0][:4]) else opts[1]})
        elif ans in ('yes', 'no'):
            out.append({'q': q, 'options': ['yes', 'no'], 'answer': ans, 'yn': True})
    return out


def parse_wordsearch(block, key):
    a = block.find('WORDSEARCH')
    if a < 0 or not key:
        return None
    end = min([x for x in (block.find('BURIED WORDS', a), len(block)) if x >= 0])
    raw = block[a:end].split('\n')
    lines = raw[1:]
    clues, k = [], 0
    while k < len(lines) and not re.match(r'^\s*\d+(st|nd|rd|th) Day', lines[k]):
        k += 1
    while k < len(lines) and (re.match(r'^\s*\d+(st|nd|rd|th) Day', lines[k]) or not lines[k].strip()):
        if lines[k].strip():
            clues.append(lines[k].strip())
        k += 1
    title = lines[k].strip() if k < len(lines) else ''
    story = lines[k + 1:]
    # a blank in the story = a line that ends with a space followed by a line starting with a space
    text = ''
    for idx, l in enumerate(story):
        if idx and ((story[idx - 1].endswith(' ') and story[idx - 1].strip()) or (l.startswith(' ') and l.strip())):
            text = text.rstrip() + ' ___ ' + l.strip()
        elif not text:
            text = l.strip()
        elif not l.strip():
            text += '\n\n'
        elif text.endswith('-'):
            text += l.strip()
        elif text.endswith('\n'):
            text += l.strip()
        else:
            # a sentence that ends a line and the next starts a new paragraph is unknowable; keep one text
            text += ' ' + l.strip()
    text = re.sub(r'[ \t]+', ' ', text).strip()
    answers = [key.get(n, '').strip() for n in range(1, 6)]
    if text.count('___') != 5:
        return None
    return {'title': title, 'clues': clues, 'text': text, 'answers': answers}


def main(src, dst):
    doc = fitz.open(src)
    t = clean('\n'.join(p.get_text() for p in doc))
    ka = t.find('ANSWERS\n  WEEK 1\n')
    kb = t.find('ANSWERS\n  WEEK A')
    keys = parse_key('\n' + t[ka + len('ANSWERS'):kb if kb > 0 else None])
    body = t[:ka]
    weeks, problems = {}, []
    for w in range(1, 47):
        k = keys.get(w, {})
        days = []
        for d in range(1, 5):
            a = body.find('WEEK %d  DAY %d\n' % (w, d))
            nxt = [x for x in (body.find('NEW WORDS', a + 10), body.find('WEEK %d  DAY 5' % w, a + 10)) if x > 0]
            blk = body[a:min(nxt)]
            try:
                day = parse_day(blk, {'days': k.get('days', {}).get(d, {})})
                day['p'] = mark_words(day['p'], day['_words'])
                days.append(day)
            except Exception as e:  # noqa
                problems.append('%d.%d: %s' % (w, d, e))
                days.append(None)
        a = body.find('WEEK %d  DAY 5' % w)
        b = body.find('NEW WORDS', a)
        blk5 = body[a:b if b > 0 else None]
        weeks[str(w)] = {
            'days': days,
            'review': parse_review(blk5, k.get('review', {})),
            'sensible': parse_sensible(blk5, k.get('sensible')),
            'ws': parse_wordsearch(blk5, k.get('ws')),
        }
    for w, wk in weeks.items():
        for d, day in enumerate(wk['days']):
            if not day:
                continue
            for s in day['s']:
                if s.count('___') != 1 or s.endswith('='):
                    problems.append('%s.%d sentence: %s' % (w, d + 1, s[:70]))
            if not all(day['d']):
                problems.append('%s.%d definitions' % (w, d + 1))
            day['w'] = [re.sub(r'\(.*?\)', '', x).strip() for x in day.pop('_words')]
            day.pop('_idiom')
        if len(wk['review']['words']) != 20:
            problems.append('%s review %d' % (w, len(wk['review']['words'])))
        if not wk['ws']:
            problems.append('%s wordsearch' % w)
    out = {'schema': 'en-book/v1', 'title': 'Учебник: 46 недель', 'stamp': int(time.time()), 'weeks': weeks}
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print('weeks:', len(weeks), 'problems:', len(problems))
    for p in problems:
        print(' ', p)


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main(sys.argv[1], sys.argv[2])
