"""Generate lightweight WebP preview thumbnails for renders/ and drawings/ used by index.html."""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]


def build_thumbs():
    render_out = ROOT / 'assets/thumbs/renders'
    drawing_out = ROOT / 'assets/thumbs/drawings'
    render_out.mkdir(parents=True, exist_ok=True)
    drawing_out.mkdir(parents=True, exist_ok=True)

    render_count = 0
    render_src_bytes = 0
    render_dst_bytes = 0
    for src in sorted((ROOT / 'renders').glob('*.png')):
        dst = render_out / f'{src.stem}.webp'
        render_src_bytes += src.stat().st_size
        with Image.open(src) as im:
            im = im.convert('RGB')
            im.thumbnail((1280, 960), Image.Resampling.LANCZOS)
            im.save(dst, format='WEBP', quality=84, method=5)
        render_dst_bytes += dst.stat().st_size
        render_count += 1

    drawing_count = 0
    drawing_src_bytes = 0
    drawing_dst_bytes = 0
    for src in sorted((ROOT / 'drawings').glob('*.png')):
        dst = drawing_out / f'{src.stem}.webp'
        drawing_src_bytes += src.stat().st_size
        with Image.open(src) as im:
            im = im.convert('RGB')
            im.thumbnail((1280, 906), Image.Resampling.LANCZOS)
            im.save(dst, format='WEBP', quality=84, method=5)
        drawing_dst_bytes += dst.stat().st_size
        drawing_count += 1

    print(
        f'WEB THUMBS PASS: {render_count} renders '
        f'({render_src_bytes/1048576:.1f} -> {render_dst_bytes/1048576:.2f} MiB), '
        f'{drawing_count} drawings '
        f'({drawing_src_bytes/1048576:.1f} -> {drawing_dst_bytes/1048576:.2f} MiB)'
    )


if __name__ == '__main__':
    build_thumbs()
