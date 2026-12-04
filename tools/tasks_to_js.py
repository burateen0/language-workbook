"""tasks.json → tasks.js для «Слов дня» (локально, файл не коммитится).
Запуск: python tools/tasks_to_js.py [english_workbooks/tasks.json] [english_workbooks/tasks.js]"""
import json, sys
src = sys.argv[1] if len(sys.argv) > 1 else 'english_workbooks/tasks.json'
dst = sys.argv[2] if len(sys.argv) > 2 else 'english_workbooks/tasks.js'
data = json.load(open(src, encoding='utf-8'))
with open(dst, 'w', encoding='utf-8') as f:
    f.write('window.EN_TASKS = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
print(f'{dst}: {len(data["weeks"])} недель + {len(data.get("bonus_weeks", []))} бонусных')
