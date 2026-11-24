BLENDER ?= tools/blender-4.2.3-linux-x64/blender
ESBUILD ?= tools/web/node_modules/.bin/esbuild
PYTHON ?= python3

.PHONY: help design glb viewer thumbs gallery sheets delivery check clean-tmp

help:
	@echo "可用目标："
	@echo "  make design    - 刷新 model/design.json 与 model/design-data.js"
	@echo "  make glb       - 从现有 .blend 预合批并导出 Draco + WebP GLB"
	@echo "  make viewer    - 使用 esbuild 重新打包 viewer/viewer.bundle.js"
	@echo "  make thumbs    - 为 renders/ 与 drawings/ 生成轻量 WebP 预览图"
	@echo "  make gallery   - 重建 精装效果图/index.html、缩略图与总览"
	@echo "  make sheets    - 重新生成 39 页图纸 SVG/PNG/PDF"
	@echo "  make delivery  - 全量打包交付 ZIP、单文件离线 3D 与 site/"
	@echo "  make check     - 运行项目一致性、链接、GLB 与权限校验"
	@echo "  make clean-tmp - 清理本地 tmp/ 与 .blend1 缓存"

design:
	$(PYTHON) -c "import json,sys; from pathlib import Path; sys.path.insert(0,'scripts'); from design import design_data; t=json.dumps(design_data(),ensure_ascii=False,indent=2); Path('model/design.json').write_text(t); Path('model/design-data.js').write_text('window.HOUSE_DESIGN='+t+';')"

glb:
	$(BLENDER) -b model/courtyard-house.blend --python-exit-code 1 --python scripts/export_glb.py

viewer:
	$(ESBUILD) viewer/viewer.js --bundle --format=iife --minify --alias:three/addons=./tools/web/node_modules/three/examples/jsm --alias:three=./tools/web/node_modules/three --outfile=viewer/viewer.bundle.js

thumbs:
	$(PYTHON) scripts/build_web_thumbs.py

gallery:
	$(PYTHON) scripts/build_interior_gallery.py

sheets:
	$(PYTHON) scripts/draw_sheets.py

delivery:
	$(PYTHON) scripts/build_delivery.py

check:
	$(PYTHON) scripts/check_project.py
	$(PYTHON) check/validate-Q-finish.py

clean-tmp:
	rm -rf tmp/* model/*.blend1
