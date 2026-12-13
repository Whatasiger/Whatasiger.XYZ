"""python tools/baihua-font.py ChenYuluoyan-Thin.ttf LXGWWenKai-Regular.ttf"""
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1] / 'source'
out = root / 'gizmo/baihua'
page = (out / 'index.html').read_text(encoding='utf-8')
card = (root / '_data/gizmo.yml').read_text(encoding='utf-8').split('style: baihua', 1)[1].split('\n- ', 1)[0]
title = re.search(r'<h1>(.*?)</h1>', page)[1]
page = re.sub(r'</?span>', '', page)
copy = ''.join(re.findall(r'<(?:p|small)[^>]*>([^<]+)', page))
copy += ''.join(re.findall(r'  (?:action|status): (.+)', card))

def build(path, stem, family, text):
    font = TTFont(path)
    missing = set(text) - set(map(chr, font.getBestCmap()))
    if missing:
        raise ValueError(missing)
    options = subset.Options()
    options.name_IDs += [13, 14]
    slicer = subset.Subsetter(options=options)
    slicer.populate(text=text)
    slicer.subset(font)
    names = font['name']
    for record in names.names:
        if record.nameID in (1, 3, 4, 6):
            record.string = family.replace(' ', '') if record.nameID == 6 else family
        elif record.nameID == 2:
            record.string = 'Regular'
    font['OS/2'].usWeightClass = 400
    font.flavor = 'woff2'
    font.save(out / (stem + '.woff2'))

build(sys.argv[1], 'ink', 'Baihua Ink', title)
build(sys.argv[2], 'text', 'Baihua Text', copy)
