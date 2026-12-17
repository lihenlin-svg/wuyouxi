"""Build the static site using only verified release files stored in this repository."""
from hashlib import sha256
import json
from pathlib import Path
import re
from zipfile import ZipFile
from io import BytesIO

ROOT = Path(__file__).resolve().parent
PARTS = ROOT/'release'
SITE = ROOT/'_site'
WEB = ROOT/'web'

def check(ok, message):
    if not ok:
        raise ValueError(message)

def sha(data):
    return sha256(data).hexdigest()

def build():
    manifest = json.loads((PARTS/'checks.json').read_text(encoding='utf-8'))
    written = set()
    # The archives hold the unchanged media. Use the current published
    # presentation for the page, script and styles before verifying hashes.
    presentation = {'index.html','assets/edition.css','assets/edition.js'}
    stats = dict(gallery=0, cache=0, bytes=0)
    def put(name, data):
        check(name not in written and re.fullmatch(r'[a-z0-9][a-zA-Z0-9._/-]*',name)
              and not any(not k or k.startswith('.') for k in name.split('/')), name)
        target = SITE/name
        check(target.resolve().is_relative_to(SITE.resolve()), name)
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(data)
        written.add(name)

    for part, size, count, digest in manifest:
        check(re.fullmatch(r'(gallery|cache)-[0-9]{2}\.zip',part),part)
        archive = PARTS/part
        tag = part.split('-')[0]
        segments = sorted(PARTS.glob(part+'.[0-9][0-9][0-9]'))
        check(bool(segments) != archive.is_file(),part)
        check(all(p.name == part+f'.{i:03}' for i,p in enumerate(segments,1)),part)
        payload = b''.join(p.read_bytes() for p in segments) if segments else archive.read_bytes()
        check(len(payload) == size and sha(payload) == digest, part)
        with ZipFile(BytesIO(payload)) as z:
            check(count == len(z.infolist()), part)
            for info in z.infolist():
                name = info.filename
                check(info.file_size < 15_000_000 and not info.is_dir(), name)
                is_cache = bool(re.fullmatch(r'device/[a-f0-9]{64}\.bin', name))
                check(is_cache == (tag == 'cache'), name)
                data = (WEB/name).read_bytes() if name in presentation else z.read(info)
                if is_cache:
                    check(sha(data) == Path(name).stem, name)
                else:
                    stats['bytes'] += len(data)
                put(name, data)
                stats[tag] += 1
    # Small thumbnail indexes are independent of the archived, immutable artwork.
    for file in sorted((WEB/'assets').glob('frames-*.json')):
        name = file.relative_to(WEB).as_posix()
        data = file.read_bytes()
        check(isinstance(json.loads(data), dict), name)
        put(name, data)
        stats['bytes'] += len(data)
        stats['gallery'] += 1
    check(stats == dict(gallery=1674,cache=82,bytes=318006636),stats)
    for k in ['device.js','library.json','app.webmanifest','icon192.png','icon.png']:
        put(k,(WEB/k).read_bytes())
    library = json.loads((SITE/'library.json').read_bytes())
    check(sha((SITE/'device.js').read_bytes()) == library['deviceSha'], 'Wrong device script')
    check(len(library['files']) == 1538 and len(library['newProjects']) == 9, 'Missing media')
    for digest, length in library['blocks']:
        check((SITE/'device'/(digest+'.bin')).stat().st_size == length, digest)
    for name, digest in library['essentials'].items():
        check(name in written and sha((SITE/name).read_bytes()) == digest, name)
    check(set(library['files']).issubset(written), 'Unexpected device media')
    for key, (n,offset,length) in library['files'].items():
        check(offset >= 0 and length > 0 and offset+length <= library['blocks'][n][1], key)
    html = (SITE/'index.html').read_text(encoding='utf-8')
    check('content="'+library['release']+'"' in html, 'Wrong portfolio release')
    sw = (WEB/'sw.js').read_text(encoding='utf-8')
    worker_id = sha(sw.encode()+(SITE/'device.js').read_bytes()+(SITE/'library.json').read_bytes()+html.encode())[:16]
    line = '<meta name="offline-edition" content="'+worker_id+'"><link rel="manifest" href="./app.webmanifest"><script defer src="./device.js?v='+worker_id+'"></script>'
    html = html.replace('</head>',line+'\n</head>')
    (SITE/'index.html').write_text(html, encoding='utf-8', newline='\n')
    put('sw.js',sw.replace('__BUILD__',worker_id).replace('__CATALOG__',sha((SITE/'library.json').read_bytes())).encode())
    check(written=={p.relative_to(SITE).as_posix() for p in SITE.rglob('*') if p.is_file()}, 'Unexpected output')
    print(f"Published files ready: {len(written)} | release {library['release']} | offline {worker_id}")
    portfolio_src = WEB / 'portfolio'
    if portfolio_src.is_dir():
        import shutil
        portfolio_dst = SITE / 'portfolio'
        if portfolio_dst.exists():
            shutil.rmtree(portfolio_dst)
        shutil.copytree(portfolio_src, portfolio_dst)
        check((portfolio_dst / 'index.html').is_file(), 'Missing portfolio index.html')
        portfolio_count = sum(1 for p in portfolio_dst.rglob('*') if p.is_file())
        print(f"Portfolio edition ready: {portfolio_count} files at /portfolio/")

if __name__ == '__main__':
    build()