#!/usr/bin/env node
// 產生範例資料 src/sample/nation.json ( build 時複製到 dist/sample/, 圖表執行時才載入 ):
//
//   node tool/sample.js
//
// 只用地圖檔裡的資料 ( 要先跑 tool/map.js ): 面積 ( 簡化前、裁掉海域後的陸地面積 ) 與行政區的類型 ( 依名稱 ).
// 每個區縣一列, 另加每個地級一列 ( 區縣欄空白 ). 名稱用繁體. 全國圖取地級的列, 省圖取該省區縣的列 ( src/index.ls 的 sample )
const fs = require('fs');
const path = require('path');
const { feature } = require('topojson-client');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'src', 'map');
const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));

const countyType = (p) => {
  if (p.code.endsWith('00')) return '不設區的市';
  if (/(区|特区|林区)$/.test(p.name)) return '市轄區';
  if (/市$/.test(p.name)) return '縣級市';
  if (/(自治县|自治旗)$/.test(p.name)) return '自治縣 / 旗';
  if (/(县|旗)$/.test(p.name)) return '縣 / 旗';
  return '其他';
};
const prefType = (p, prov) => {
  if (prov.municipality) return '直轄市';
  if (prov.sar) return '特別行政區';
  if (p.code.length === 6) return '省直轄縣級';
  if (/自治州$/.test(p.name)) return '自治州';
  if (/(地区|盟)$/.test(p.name)) return '地區 / 盟';
  return '地級市';
};

const rows = [];
for (const prov of index.provinces) {
  const topo = JSON.parse(fs.readFileSync(path.join(dir, 'province', `${prov.code}.json`)));
  const read = (k) => feature(topo, topo.objects[k]).features.map((f) => f.properties);
  const prefs = Object.fromEntries(read('prefecture').map((p) => [p.code, p]));
  for (const p of Object.values(prefs)) rows.push([prov.hant, p.hant, '', p.area, prefType(p, prov)]);
  for (const c of read('county')) rows.push([prov.hant, prefs[c.pref].hant, c.hant, c.area, countyType(c)]);
}
const out = path.join(root, 'src', 'sample', 'nation.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ head: ['省', '地級', '區縣', '面積', '類型'], units: { 面積: 'km²' }, rows }));
console.log(`${rows.length} rows, ${(fs.statSync(out).size / 1024).toFixed(0)}KB`);
