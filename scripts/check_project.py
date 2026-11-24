"""Unified project consistency, link, asset, GLB and permission validator."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
import base64
import json
import stat
import struct

ROOT = Path(__file__).resolve().parents[1]

STALE_PATTERNS = {
    '3d.html': ['I 版模型', 'I版模型'],
    'viewer/viewer.js': ['I 版模型', 'I版模型', '东窗下换鞋凳', '精装方案 O · 衣柜'],
    '精装效果图/index.html': ['Q版浅色精装 · 2026-11-07', '厨房补墙面砖、开放层架', '卫浴补墙裙砖'],
    'site/index.html': ['O版手机查看'],
    'README.md': ['12 张室内高清图', '10.0.24.215'],
}


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.links = []

    def handle_starttag(self, tag, attrs):
        attr_map = dict(attrs)
        if 'id' in attr_map:
            self.ids.add(attr_map['id'])
        for key, value in attrs:
            if key in ('href', 'src') and value:
                self.links.append(value)


def check_html_links():
    pages_to_check = [
        ROOT / 'index.html',
        ROOT / '3d.html',
        ROOT / 'engineering-guide.html',
        ROOT / '精装效果图/index.html',
        ROOT / 'site/index.html',
        ROOT / 'site/3d.html',
        ROOT / 'site/engineering-guide.html',
        ROOT / 'site/精装效果图/index.html',
        ROOT / 'site/renders/index.html',
    ]
    parsed = {}
    for page in pages_to_check:
        assert page.is_file(), f'Missing HTML page: {page}'
        p = PageParser()
        p.feed(page.read_text())
        parsed[page.resolve()] = p

    total_links = 0
    for page in pages_to_check:
        p = parsed[page.resolve()]
        for value in p.links:
            total_links += 1
            u = urlsplit(value)
            if u.scheme or u.netloc:
                continue
            target = (page.parent / unquote(u.path)).resolve() if u.path else page.resolve()
            assert target.exists(), f'Broken link in {page.relative_to(ROOT)}: {value}'
            if u.fragment and target in parsed:
                assert unquote(u.fragment) in parsed[target].ids, (
                    f'Missing anchor #{u.fragment} in {target.relative_to(ROOT)} (from {page.relative_to(ROOT)})'
                )
    return total_links


def check_model_and_data():
    design = json.loads((ROOT / 'model/design.json').read_text())
    design_js = json.loads((ROOT / 'model/design-data.js').read_text().split('=', 1)[1].strip().rstrip(';'))
    assert design == design_js, 'design.json and design-data.js differ'

    glb = (ROOT / 'model/courtyard-house.glb').read_bytes()
    assert glb[:4] == b'glTF' and struct.unpack('<I', glb[8:12])[0] == len(glb), 'Invalid GLB header/length'
    assert len(glb) <= 10 * 1048576, f'Optimized GLB unexpectedly large: {len(glb)/1048576:.2f} MiB'

    site_glb = (ROOT / 'site/model/courtyard-house.glb').read_bytes()
    assert site_glb == glb, 'site/model/courtyard-house.glb out of sync with model/'

    scene_b64 = (ROOT / 'model/scene-data.js').read_text().split("'", 2)[1]
    assert base64.b64decode(scene_b64) == glb, 'scene-data.js out of sync with GLB'
    return round(len(glb) / 1048576, 2)


def check_no_stale_strings():
    for rel, patterns in STALE_PATTERNS.items():
        text = (ROOT / rel).read_text()
        for pat in patterns:
            assert pat not in text, f'Stale text "{pat}" found in {rel}'


def check_permissions():
    site_dir = ROOT / 'site'
    mode = stat.S_IMODE(site_dir.stat().st_mode)
    assert mode & 0o055 == 0o055, f'site/ directory permissions too restrictive: {oct(mode)}'
    for p in [
        ROOT / 'docs/手机端查看方式.md',
        ROOT / 'docs/revision-Q-details.md',
        ROOT / 'scripts/interior_details.py',
    ]:
        if p.exists():
            fmode = stat.S_IMODE(p.stat().st_mode)
            assert fmode & 0o044 == 0o044, f'File permissions too restrictive: {p.relative_to(ROOT)} ({oct(fmode)})'


def check_site_limits():
    site_dir = ROOT / 'site'
    for p in site_dir.rglob('*'):
        if p.is_file():
            assert p.stat().st_size <= 25 * 1048576, f'Cloudflare 25 MiB limit exceeded: {p}'


def main():
    links = check_html_links()
    glb_mib = check_model_and_data()
    check_no_stale_strings()
    check_permissions()
    check_site_limits()
    print(f'PROJECT CHECK PASS: {links} HTML links verified, GLB={glb_mib} MiB, zero stale texts, permissions OK.')


if __name__ == '__main__':
    main()
