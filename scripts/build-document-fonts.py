"""Reproducible static document fonts. Requires fonttools==4.59.0; no patient data."""
import hashlib
import json
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'fonts'
OUT.mkdir(parents=True, exist_ok=True)
CJK = 'https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/'
LATIN = 'https://raw.githubusercontent.com/google/fonts/809e4d8b8d7e9364a914909bb777679606c178b8/ofl/notosans/'
SOURCES = [
    ('Latin', LATIN + 'NotoSans%5Bwdth,wght%5D.ttf', LATIN + 'OFL.txt'),
    ('SC', CJK + 'Variable/TTF/Subset/NotoSansSC-VF.ttf', CJK + 'LICENSE'),
    ('JP', CJK + 'Variable/TTF/Subset/NotoSansJP-VF.ttf', CJK + 'LICENSE'),
]
manifest = []
for kind, url, license_url in SOURCES:
    raw = urlopen(url, timeout=60).read()
    font = TTFont(BytesIO(raw), recalcTimestamp=False)
    axes = {axis.axisTag: (400 if axis.axisTag == 'wght' else axis.defaultValue) for axis in font['fvar'].axes}
    font = instantiateVariableFont(font, axes, inplace=True)
    family = 'Clinical Document ' + kind
    # Static instances are modified fonts; give them a distinct family name.
    names = {1: family, 2: 'Regular', 3: family + ' Regular 1.0', 4: family + ' Regular',
             6: 'ClinicalDocument' + kind + '-Regular', 16: family, 17: 'Regular'}
    for record in font['name'].names:
        if record.nameID in names:
            record.string = names[record.nameID].encode(record.getEncoding(), errors='replace')
    destination = OUT / ('ClinicalDocument' + kind + '-Regular.ttf')
    font.save(destination)
    (OUT / ('LICENSE-' + kind + '.txt')).write_bytes(urlopen(license_url, timeout=60).read())
    manifest.append({'family': family, 'file': destination.name, 'source': url,
                     'sourceSha256': hashlib.sha256(raw).hexdigest(),
                     'sha256': hashlib.sha256(destination.read_bytes()).hexdigest(),
                     'glyphs': len(font.getBestCmap()), 'weight': 400})
    print(destination.name, destination.stat().st_size, 'bytes', flush=True)
(OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf8')
