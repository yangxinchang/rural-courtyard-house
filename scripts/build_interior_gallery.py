"""Validate rendered interiors and build an offline image gallery, WebP previews, and overview."""
from pathlib import Path
from html import escape
import json
import os
from PIL import Image, ImageDraw, ImageFont, ImageOps
from interior_views import INTERIOR_VIEWS
from material_recommendations import material_advice_html

ROOT = Path(__file__).resolve().parents[1]
folder = ROOT / '精装效果图'
thumbs_dir = folder / 'thumbs'
thumbs_dir.mkdir(parents=True, exist_ok=True)


def _find_cjk_font():
    candidates = [
        os.environ.get('GALLERY_FONT', ''),
        '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
        '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
        '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
        '/System/Library/Fonts/PingFang.ttc',
    ]
    for path in candidates:
        if path and Path(path).is_file():
            return path
    raise FileNotFoundError('未找到可用的中文字体，请安装文泉驿/思源字体或设置 GALLERY_FONT 环境变量。')


data = json.loads((folder / 'manifest.json').read_text())
views = data['views']
assert data['version'] == 'O' and len(views) == len(INTERIOR_VIEWS)
assert {view['id'] for view in views} == {view['id'] for view in INTERIOR_VIEWS}, '效果图机位清单不完整'

font_path = _find_cjk_font()
font = ImageFont.truetype(font_path, 24)
small = ImageFont.truetype(font_path, 17)
overview = Image.new('RGB', (1800, 1940), '#f3efe6')
draw = ImageDraw.Draw(overview)
draw.text((36, 23), '院居 · 2026-11-20 浅色精装与选材深化', font=ImageFont.truetype(font_path, 36), fill='#293c33')
draw.text((38, 77), 'P／Q版浅色 · 浅橡木／暖白／米色织物 · 后排石纹砖去波导线 · 厨卫墙砖到顶与封闭吊柜', font=font, fill='#71665a')

cards = []
for i, view in enumerate(views):
    name = view['file']
    assert Path(name).name == name and name.endswith('.png'), name
    thumb_name = Path(name).with_suffix('.webp').name
    thumb_path = thumbs_dir / thumb_name
    with Image.open(folder / name) as image:
        assert image.size == (2560, 1440), (name, image.size)
        rgb = image.convert('RGB')
        thumb = ImageOps.fit(rgb, (552, 310))
        web_thumb = rgb.copy()
        web_thumb.thumbnail((1280, 720), Image.Resampling.LANCZOS)
        web_thumb.save(thumb_path, format='WEBP', quality=84, method=5)
    x = 36 + (i % 3) * 588
    y = 130 + (i // 3) * 355
    overview.paste(thumb, (x, y))
    draw.text((x, y + 319), view['name'], font=font, fill='#293c33')
    cards.append(
        f'<figure><a href="{escape(name)}">'
        f'<img src="thumbs/{escape(thumb_name)}" alt="{escape(view["name"])}精装设计效果" width="1280" height="720" loading="lazy">'
        f'</a><figcaption>{escape(view["name"])}<a href="{escape(name)}" download>保存 2K 原图</a></figcaption></figure>'
    )
    if view.get('note'):
        cards[-1] = cards[-1].replace('</figure>', f'<p>{escape(view["note"])}</p></figure>')

draw.text((36, 1910), '设计渲染，非已施工照片；家具、软装与灯具规格以选样和深化设计为准。', font=small, fill='#71665a')
overview.save(folder / '00-精装总览.jpg', quality=92, optimize=True)

html = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>院居 · 浅色精装效果图</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3efe6;color:#293c33;font:15px/1.7 "Noto Sans CJK SC","Microsoft YaHei",sans-serif}a{color:inherit;text-underline-offset:5px}a:focus-visible{outline:3px solid #a8824c;outline-offset:5px}header,main,footer{max-width:1440px;margin:auto;padding:24px 32px}header{display:flex;justify-content:space-between;gap:20px;border-bottom:1px solid #d1c8b9}nav{display:flex;gap:22px;flex-wrap:wrap}.intro{padding:26px 0 28px;max-width:850px}h1{font:500 clamp(30px,5vw,56px)/1.2 "Noto Serif CJK SC",serif;margin:0 0 18px}p{color:#71665a;margin:8px 0}.gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:34px 24px}figure{margin:0}img{width:100%;height:auto;display:block;background:#e2dacb}figcaption{display:flex;justify-content:space-between;gap:15px;margin-top:10px;font-size:17px}figcaption a{font-size:13px;color:#71665a}footer{font-size:12px;color:#71665a;border-top:1px solid #d1c8b9;margin-top:35px}@media(max-width:700px){header,main,footer{padding:20px 16px}header{flex-wrap:wrap}.gallery{grid-template-columns:1fr;gap:28px}.intro{padding:12px 0 25px}nav{gap:15px}}
.material-photo-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px;margin:20px 0 38px}.material-photo-grid figure{background:#faf7f0;border:1px solid #d7cebf;min-width:0}.material-photo-image{display:block;height:200px;padding:10px;background:#e8e5dc}.material-photo-image img{height:100%;width:100%;object-fit:contain;background:transparent}.material-photo-grid figcaption{display:block;padding:15px;font-size:15px;line-height:1.65;margin:0}.material-photo-grid figcaption strong{font-weight:500}.material-photo-grid figcaption p{font-size:13px}.material-photo-grid figcaption small,.material-photo-grid figcaption a{font-size:11px;color:#71665a}.material-photo-grid a:focus-visible{outline:3px solid #a8824c;outline-offset:2px}@media(max-width:1100px){.material-photo-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:700px){.material-photo-grid{grid-template-columns:1fr}.material-photo-image{height:250px}}.material-advice{margin-top:56px;padding-top:28px;border-top:1px solid #cfc5b5;scroll-margin-top:24px}.material-advice>h2{font:500 clamp(26px,4vw,40px)/1.3 "Noto Serif CJK SC",serif;margin:0 0 18px}.material-advice>h2:not(:first-child){font:500 24px/1.4 "Noto Serif CJK SC",serif;margin-top:34px}.material-advice>p{max-width:900px}.material-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin-top:18px}.material-grid article{background:#faf7f0;border:1px solid #d7cebf;padding:22px 24px;min-width:0}.material-grid h3{font-size:18px;font-weight:500;margin:0 0 12px;display:flex;align-items:center;gap:10px}.material-swatch{width:24px;height:24px;border:1px solid #c2b8a8;flex:none}.material-choice{color:#293c33}.material-grid ul{padding-left:20px;color:#71665a;font-size:14px}.material-grid li{margin:7px 0}.material-refs{font-size:12px}.material-refs a{display:inline-block;padding:2px 4px}.material-advice details{margin-top:26px;padding:18px 20px;border:1px solid #d7cebf;overflow-wrap:anywhere}.material-advice summary{cursor:pointer;font-size:16px}.material-advice details li{margin:8px 0}.material-advice [id^=material-source-]:target{background:#e6dcc9}@media(max-width:700px){.material-grid{grid-template-columns:1fr}.material-grid article{padding:18px}.material-advice{margin-top:36px}.material-grid h3{font-size:17px}}</style></head><body><header><a href="../index.html">院居 · 六人院落住宅</a><nav><a href="../3d.html">交互3D</a><a href="../engineering-guide.html">工程交底手册</a><a href="../drawings/农村院落住宅-水电深化P.pdf">当前图册 · 39页</a><a href="00-精装总览.jpg">图片总览</a><a href="#material-advice">装修选材建议</a></nav></header><main><div class="intro"><h1>浅橡木、暖白与米色织物，落在家的尺度里。</h1><p>2026-11-20 精装与选材深度升级：暖白墙面、浅橡木门与柜体、米色亚麻软包、浅灰米石纹地面；后排卧室与公区通铺石纹砖并取消黑色波导线，仅前屋客房留浅橡木纹地面；二楼晾衣亭顶棚改浅灰米金属顶与浅木柱梁。</p><p>以下 13 张为同一模型的精装细节重渲：厨房墙砖通铺到顶、补冰箱顶柜并升级北墙三门封闭吊柜；全屋卫浴取消半高墙裙改为墙砖绕窗通铺到顶、升级电热毛巾架与储物镜柜壁龛；全屋衣柜与高柜补到顶封板防积灰；客厅／家庭厅升级通顶电视背景与离地 200mm 悬空电视柜；堂屋圆桌南移 300mm 并配薄款备餐柜与防溅轨道插座；避雨门厅改双格开放鞋格配接水托盘、挂衣钩加防污背板。页面展示轻量 WebP 预览图，点击可查看或保存 2560×1440 高清 PNG 原图。</p><p>本轮在保持既定平面布局、五列衣柜位置与 P 版水电的基础上深化精装实用性；家具与软装为尺寸示意，材质、颜色与灯具规格以选样为准；图片后附本案装修材料建议。</p></div><div class="gallery">''' + ''.join(cards) + '''</div>''' + material_advice_html() + '''</main><footer>精装方案 P／Q · 2026-11-20 · 设计渲染，非已施工现场照片。材料、软装与安装按实测、样板及具体产品深化。</footer></body></html>'''

(folder / 'index.html').write_text(html)
print('INTERIOR GALLERY PASS:', len(views), 'full-resolution images, WebP thumbs, overview and offline HTML.')
