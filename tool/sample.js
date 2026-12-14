#!/usr/bin/env node
// 產生範例資料 src/sample/nation.json ( build 時複製到 dist/sample/, 圖表執行時才載入 ):
//
//   node tool/sample.js
//
// 只用地圖檔裡的資料 ( 要先跑 tool/map.js ): 面積 ( 簡化前、裁掉海域後的陸地面積 ) 與行政區的類型 ( 依名稱 ),
// 加上虛構的「指數」: 常態分布的亂數 ( 固定種子 ), 省、地級、區縣各加一層, 相鄰的單位比較接近. 地級的指數是它的區縣的平均.
// 每個區縣一列, 另加每個地級一列 ( 區縣欄空白 ) 與每個省一列 ( 地級、區縣欄空白, 指數是地級的平均 ). 名稱用繁體. 全國圖取地級的列, 省圖取該省區縣的列 ( src/index.ls 的 sample ).
// 含台灣 ( 選用的地區 ), 不含釣魚台
const fs = require('fs');
const path = require('path');
const { feature } = require('topojson-client');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'src', 'map');
const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));

// 固定種子的亂數 ( mulberry32 ) 與常態分布 ( Box-Muller )
let seed = 20261214;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const normal = (sd) => sd * Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const round = (v) => Math.round(Math.max(v, 10) * 10) / 10;

const sum = (ps) => ps.reduce((a, p) => a + p.area, 0);

const countyType = (p) => {
  if (/^\d{8}$/.test(p.code)) return /(乡|镇)$/.test(p.name) ? '鄉 / 鎮' : /市$/.test(p.name) ? '縣轄市' : '區';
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
  if (prov.code === '71') return /县$/.test(p.name) ? '縣' : '市';
  if (p.code.length === 6) return '省直轄縣級';
  if (/自治州$/.test(p.name)) return '自治州';
  if (/(地区|盟)$/.test(p.name)) return '地區 / 盟';
  return '地級市';
};

const rows = [];
for (const prov of index.provinces) {
  const topo = JSON.parse(fs.readFileSync(path.join(dir, 'province', `${prov.code}.json`)));
  const read = (k) => feature(topo, topo.objects[k]).features.map((f) => f.properties);
  const prefs = Object.fromEntries(read('prefecture').filter((p) => !p.extra).map((p) => [p.code, p]));
  const counties = read('county').filter((c) => !c.extra);
  const pv = 100 + normal(12);
  const at = rows.push([prov.hant, '', '', 0, sum(Object.values(prefs)), '']) - 1;
  const means = [];
  for (const p of Object.values(prefs)) {
    const fv = pv + normal(10);
    const cs = counties.filter((c) => c.pref === p.code).map((c) => [prov.hant, p.hant, c.hant, round(fv + normal(8)), c.area, countyType(c)]);
    const mean = cs.length ? cs.reduce((a, r) => a + r[3], 0) / cs.length : fv;
    rows.push([prov.hant, p.hant, '', round(mean), p.area, prefType(p, prov)], ...cs);
    means.push(mean);
  }
  rows[at][3] = round(means.reduce((a, b) => a + b, 0) / means.length);
  rows[at][5] = prov.code === '71' ? '地區' : prov.municipality ? '直轄市' : prov.sar ? '特別行政區' : /自治区$/.test(prov.name) ? '自治區' : '省';
}
const out = path.join(root, 'src', 'sample', 'nation.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ head: ['省', '地級', '區縣', '指數', '面積', '類型'], units: { 面積: 'km²' }, rows }));
console.log(`${rows.length} rows, ${(fs.statSync(out).size / 1024).toFixed(0)}KB`);
