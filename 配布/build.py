# 配布用ZIPを作る。使い方: py 配布/build.py
import json, pathlib, re, sys, zipfile
root = pathlib.Path(__file__).resolve().parent
src = root.parent / 'chrome-extension'
# 入れてよいファイルだけを並べる。知らないファイルがあれば止めて、混入を防ぐ
ALLOWED = ['manifest.json', 'background.js', 'app.html', 'app.css', 'app.js', 'privacy.html',
           'icons/16.png', 'icons/48.png', 'icons/128.png',
           'lib/compose.js', 'lib/length.js', 'lib/listen.js', 'lib/target.js', 'lib/tidy.js']
found = sorted(p.relative_to(src).as_posix() for p in src.rglob('*') if p.is_file())
if found != sorted(ALLOWED):
    sys.exit(f'ファイルの過不足: {set(found) ^ set(ALLOWED)}')
RISKY = r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon"
for name in ALLOWED:
    if name.endswith(('.js', '.html')):
        text = (src / name).read_text(encoding='utf-8')
        if hit := re.search(RISKY, text):
            sys.exit(f'{name} に使わない決まりの書き方があります: {hit[0]}')
        for url in re.findall(r'https?://[^\s\'"`]+', text):
            if not url.startswith('https://x.com/intent/tweet'):
                sys.exit(f'{name} に想定外のアドレスがあります: {url}')
manifest = json.loads((src / 'manifest.json').read_text(encoding='utf-8'))
if manifest['permissions'] != ['sidePanel', 'activeTab'] or 'host_permissions' in manifest:
    sys.exit('権限が増えています')
out = root / f"voice-post-assist-{manifest['version']}.zip"
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for name in ALLOWED:
        z.write(src / name, name)
print(out.name, out.stat().st_size, 'bytes,', len(ALLOWED), 'files')
