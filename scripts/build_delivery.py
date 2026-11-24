"""Stage and verify the full, mobile and offline deliveries before replacing them."""
from pathlib import Path
from html.parser import HTMLParser
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit
from zipfile import ZIP_DEFLATED, ZipFile
import base64
import json
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = 'viewer/viewer.bundle.js'
DRACO_INLINE = 'vendor/draco/draco-inline.js'
OFFLINE = 'delivery/院居-3D-单文件离线版.html'
FULL_ZIP = 'delivery/农村院落住宅-玻璃顶深化-完整方案.zip'
MOBILE_ZIP = 'delivery/农村院落住宅-O-手机查看包.zip'
MOBILE_SITE = 'delivery/手机查看站点-O'
MOBILE_REPORT = 'check/mobile-package-report.json'
GLB = 'model/courtyard-house.glb'
PDF = 'drawings/农村院落住宅-水电深化P.pdf'


class Links(HTMLParser):
    def __init__(self, path, stage):
        super().__init__()
        self.path = path
        self.stage = stage

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key not in ('href', 'src') or not value:
                continue
            if self.path == self.stage / OFFLINE:
                assert value.startswith(('data:', '#')), ('Offline resource unavailable', value)
                continue
            url = urlsplit(value)
            if not url.scheme and not url.netloc and url.path:
                target = (self.path.parent / unquote(url.path)).resolve()
                assert target.is_relative_to(self.stage) and target.is_file(), ('Missing full-package link', self.path.name, value)


def _normalize_permissions(root_dir):
    root_dir.chmod(0o755)
    for item in root_dir.rglob('*'):
        item.chmod(0o755 if item.is_dir() else 0o644)


def _escape_script(content):
    return re.sub(r'</script', lambda match: '<\\/' + match[0][2:], content, flags=re.I)


def write_draco_inline(stage):
    wrapper = (stage / 'vendor/draco/draco_wasm_wrapper.js').read_text()
    wasm_b64 = base64.b64encode((stage / 'vendor/draco/draco_decoder.wasm').read_bytes()).decode('ascii')
    inline_js = (
        'window.HOUSE_DRACO_WRAPPER=' + json.dumps(wrapper) + ';\n'
        'window.HOUSE_DRACO_WASM=' + json.dumps(wasm_b64) + ';\n'
    )
    (stage / DRACO_INLINE).write_text(inline_js)
    return inline_js


def write_offline(stage, draco_inline_js):
    data = json.loads((stage / 'model/design.json').read_text())
    data['interior_renderings'] = []
    offline = (stage / '3d.html').read_text()
    offline, count = re.subn(
        r'(<header>.*?<div>).*?(</div></header>)',
        r'\1单文件离线3D · 图册与效果图请查看完整方案包\2',
        offline,
        count=1,
        flags=re.S,
    )
    assert count == 1, 'Missing offline header'
    offline = re.sub(r'<a\b[^>]*>(.*?)</a>', r'\1', offline, flags=re.S)

    design_script = _escape_script('window.HOUSE_DESIGN=' + json.dumps(data, ensure_ascii=False) + ';')
    scene_script = _escape_script((stage / 'model/scene-data.js').read_text())
    draco_script = _escape_script(draco_inline_js)
    bundle_script = _escape_script((stage / BUNDLE).read_text())

    offline, count = re.subn(
        r'<script src="model/design-data\.js(?:\?[^"]*)?"></script>',
        lambda _: f'<script>{design_script}</script><script>{scene_script}</script><script>{draco_script}</script>',
        offline,
    )
    assert count == 1, ('Missing offline script', 'model/design-data.js')
    offline = re.sub(r'<script src="model/scene-data\.js(?:\?[^"]*)?"></script>', '', offline)
    offline, count = re.subn(
        r'<script src="' + re.escape(BUNDLE) + r'(?:\?[^"]*)?"></script>',
        lambda _: f'<script>{bundle_script}</script>',
        offline,
    )
    assert count == 1, ('Missing offline script', BUNDLE)
    (stage / OFFLINE).write_text(offline)


def build():
    files = (ROOT / 'docs/delivery-files.txt').read_text().splitlines()
    files = [name.strip() for name in files if name.strip() and not name.lstrip().startswith('#')]
    assert len(files) == len(set(files)), 'Duplicate full-package entry'
    generated = {BUNDLE, OFFLINE, DRACO_INLINE}
    for name in files:
        path = Path(name)
        assert not path.is_absolute() and '..' not in path.parts, ('Invalid delivery path', name)
        assert path.parts[0] not in {'test', 'tests', 'check', 'tmp', 'tools'}, ('Local-only delivery path', name)
        if name not in generated:
            assert (ROOT / name).is_file(), ('Missing delivery source', name)
    assert {BUNDLE, OFFLINE, DRACO_INLINE, GLB, PDF} <= set(files), 'Incomplete full-package manifest'
    mobile = ROOT / MOBILE_SITE
    if mobile.exists():
        assert (mobile / '.mobile-site-generated').is_file(), 'Refusing to replace an unowned mobile site'

    with TemporaryDirectory(prefix='.build-', dir=ROOT / 'delivery') as temp:
        stage = Path(temp)
        for name in files:
            if name in generated:
                continue
            destination = stage / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / name, destination)
        (stage / 'tools').symlink_to(ROOT / 'tools', target_is_directory=True)
        (stage / 'delivery').mkdir(exist_ok=True)
        subprocess.run([
            str(stage / 'tools/web/node_modules/.bin/esbuild'), 'viewer/viewer.js',
            '--bundle', '--format=iife', '--minify',
            '--alias:three/addons=./tools/web/node_modules/three/examples/jsm',
            '--alias:three=./tools/web/node_modules/three', f'--outfile={BUNDLE}',
        ], cwd=stage, check=True)
        draco_inline_js = write_draco_inline(stage)
        subprocess.run([sys.executable, str(stage / 'scripts/package_mobile.py')], cwd=stage, check=True)
        write_offline(stage, draco_inline_js)
        for name in files:
            if name.endswith('.html'):
                page = stage / name
                Links(page, stage).feed(page.read_text())

        staged_mobile = stage / MOBILE_SITE
        assert all(p.stat().st_size <= 25 * 1048576 for p in staged_mobile.rglob('*') if p.is_file()), 'Site asset exceeds 25 MiB'
        with ZipFile(stage / FULL_ZIP, 'w', ZIP_DEFLATED) as archive:
            for name in files:
                archive.write(stage / name, name)
        with ZipFile(stage / FULL_ZIP) as full, ZipFile(stage / MOBILE_ZIP) as small:
            assert full.testzip() is None, 'Corrupt full archive'
            for name in (GLB, PDF):
                assert full.read(name) == small.read(name), ('Delivery versions differ', name)

        # Stage clean site/ copy without leaving stale orphan files
        staged_site = stage / 'site-clean'
        shutil.copytree(staged_mobile, staged_site, ignore=shutil.ignore_patterns('.mobile-site-generated'))
        _normalize_permissions(staged_site)
        _normalize_permissions(staged_mobile)

        (ROOT / 'check').mkdir(exist_ok=True)
        for name in (BUNDLE, DRACO_INLINE, OFFLINE, FULL_ZIP, MOBILE_ZIP, MOBILE_REPORT):
            target = ROOT / name
            target.parent.mkdir(parents=True, exist_ok=True)
            (stage / name).replace(target)
            target.chmod(0o644)

        root_site = ROOT / 'site'
        if root_site.exists():
            root_site.rename(stage / 'previous-site')
        staged_site.rename(root_site)

        if mobile.exists():
            mobile.rename(stage / 'previous-mobile-site')
        staged_mobile.rename(mobile)

    print(f'DELIVERY PASS: {FULL_ZIP}, mobile ZIP, clean site/ and single-file offline viewer refreshed.')


if __name__ == '__main__':
    build()
