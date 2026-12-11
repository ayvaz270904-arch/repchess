#!/usr/bin/env python3
"""Подставляет общий расчёт в локальный GAS и готовит три файла для выкладки."""

from datetime import datetime
from pathlib import Path
import re
import shutil
import subprocess
from zoneinfo import ZoneInfo

root = Path(__file__).resolve().parents[1]
bot = root / 'gas' / 'bot.gs'
deploy = bot.parent / 'deploy'
shared = (root / 'lesson-balance.js').read_bytes().rstrip()
before = bot.read_bytes()
start = '// НАЧАЛО ОБЩЕГО РАСЧЁТА ОСТАТКА\n'.encode()
end = '// КОНЕЦ ОБЩЕГО РАСЧЁТА ОСТАТКА\n'.encode()
pattern = re.escape(start) + rb'(?s:.*?)' + re.escape(end)
source, changed = re.subn(pattern, lambda _: start + shared + b'\n' + end, before)
if changed != 1 or abs(len(source) - len(before)) > 12_000:
    raise SystemExit('Проверьте границы общего расчёта в gas/bot.gs.')

markers = [b'\nfunction eventsDropCheck() {', b'\nfunction _writeOffPreCrm(apply) {']
if any(source.count(marker) != 1 for marker in markers):
    raise SystemExit('Проверьте границы трёх файлов GAS.')
first, second = [source.index(marker) + 1 for marker in markers]
parts = [source[:first], source[first:second], source[second:]]
if not 0 < first < second < len(source) or b''.join(parts) != source:
    raise SystemExit('Неверный порядок частей.')

headers = ['', '// Вторая часть бота. Вставлять в Код2.gs.\n\n',
           '// Третья часть бота. Вставлять в Код3.gs.\n\n']
outputs = [header.encode() + part for header, part in zip(headers, parts)]
for content in [source, *outputs]:
    subprocess.run(['node', '--check'], input=content, capture_output=True, check=True)

if source != before:
    backup_dir = bot.parent / 'backup'
    backup_dir.mkdir(exist_ok=True)
    stamp = datetime.now(ZoneInfo('Europe/Moscow')).strftime('%Y%m%d_%H%M%S_%f')
    shutil.copy2(bot, backup_dir / f'bot.gs.pre-balance-sync.{stamp}')
    bot.write_bytes(source)

deploy.mkdir(exist_ok=True)
for name, content in zip(['Код.gs', 'Код2.gs', 'Код3.gs'], outputs):
    path = deploy / name
    path.write_bytes(content)
    print(f'{path.relative_to(root)} — {content.count(bytes([10]))} строк, {len(content)} байт')
