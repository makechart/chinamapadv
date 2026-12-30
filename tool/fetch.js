#!/usr/bin/env node
// 下載地圖的原始資料到 .cache/ ( 已有就不重抓 ). tool/map.js 會先呼叫它
//
//   node tool/fetch.js
//
//  - .cache/osm/<ISO>.json   OpenStreetMap 各省 ( 含港澳 ) 的行政區 ( admin_level 4 / 5 / 6 ), Overpass 的 JSON
//  - .cache/osm/TW-names.json 台灣的縣市、鄉鎮 ( admin_level 4 / 7 / 8, 形狀用 pdmaptw ) 的名稱與中心點, 只用來取英文名
//  - .cache/land/china.*      OSM 的陸地 ( osmdata.openstreetmap.de 的 simplified land polygons, ODbL ), 只留中國一帶、轉成經緯度.
//                             OSM 中國的行政界含海域, 用它裁掉. Natural Earth 1:10m 少了很多小島 ( 長海縣只剩 2% )
//
// Overpass 用 OVERPASS 環境變數指定 ( 預設 maps.mail.ru 的鏡像; overpass-api.de 對大量查詢會封鎖 IP ).
// 一省一個查詢, 之間停 PAUSE 秒, 失敗 ( 429 / 504 等 ) 等久一點再試
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const OVERPASS = process.env.OVERPASS || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const PAUSE = 10;
const cache = path.join(__dirname, '..', '.cache');

// 31 個省級行政區 ( OSM 的 ISO3166-2 ) 與港澳
const PROVINCES = [
  'CN-BJ', 'CN-TJ', 'CN-HE', 'CN-SX', 'CN-NM', 'CN-LN', 'CN-JL', 'CN-HL', 'CN-SH', 'CN-JS', 'CN-ZJ',
  'CN-AH', 'CN-FJ', 'CN-JX', 'CN-SD', 'CN-HA', 'CN-HB', 'CN-HN', 'CN-GD', 'CN-GX', 'CN-HI', 'CN-CQ',
  'CN-SC', 'CN-GZ', 'CN-YN', 'CN-XZ', 'CN-SN', 'CN-GS', 'CN-QH', 'CN-NX', 'CN-XJ'
];
const EXTRA = ['CN-HK', 'CN-MO'];
// 依實際控制從中國扣掉的地區: 阿魯納恰爾邦 ( 藏南 ). OSM 的西藏自治區範圍含這裡, 印度的行政區也會被抓進來
const CUT = ['IN-AR'];
// 台灣 ( 形狀用 pdmaptw ): 只抓縣市、鄉鎮的名稱 ( 英文名 ) 與中心點
const NAMES = ['TW-names'];
const LAND = 'https://osmdata.openstreetmap.de/download/simplified-land-polygons-complete-3857.zip';
// 南到北緯 3 度: 南海諸島 ( 三沙, 選用 )
const BBOX = '73,3,136,54';

const sleep = (s) => new Promise((res) => setTimeout(res, s * 1000));

const query = (iso) => NAMES.includes(iso) ? `[out:json][timeout:900];
area["ISO3166-1"="${iso.split('-')[0]}"]->.a;
(relation(area.a)["boundary"="administrative"]["admin_level"~"^(4|7|8)$"];);
out tags center;` : CUT.includes(iso) ? `[out:json][timeout:900];
relation["ISO3166-2"="${iso}"]["boundary"="administrative"];
out body; >; out skel qt;` : `[out:json][timeout:900];
area["ISO3166-2"="${iso}"]->.a;
(relation(area.a)["boundary"="administrative"]["admin_level"~"^(3|4|5|6)$"];);
out body; >; out skel qt;`;

const overpass = async (iso, out) => {
  for (let i = 0; ; i++) {
    const r = await fetch(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: query(iso) }) });
    const text = r.ok ? await r.text() : '';
    // 逾時等錯誤也可能回 200, 內容是 remark 或 HTML
    if (r.ok && text.startsWith('{') && !/"remark":\s*"runtime error/.test(text)) {
      fs.writeFileSync(out, text);
      return text.length;
    }
    if (i >= 8) throw new Error(`${iso}: ${r.status} ${text.slice(0, 200)}`);
    console.log(`  ${iso}: ${r.status}, retry in ${60 * Math.min(i + 1, 5)}s`);
    await sleep(60 * Math.min(i + 1, 5));
  }
};

const download = async (url, out) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
};

// isos: 只抓這些 ( 測試用 ), 預設全部
const run = async (isos = [...PROVINCES, ...EXTRA, ...CUT]) => {
  const osm = path.join(cache, 'osm');
  fs.mkdirSync(osm, { recursive: true });
  let first = true;
  for (const iso of [...new Set([...isos, ...CUT, ...NAMES])]) {
    const out = path.join(osm, `${iso}.json`);
    if (fs.existsSync(out)) continue;
    if (!first) await sleep(PAUSE);
    first = false;
    console.log(`overpass ${iso} ...`);
    const n = await overpass(iso, out + '.part');
    fs.renameSync(out + '.part', out);
    console.log(`  ${(n / 1048576).toFixed(1)}MB`);
  }
  const dir = path.join(cache, 'land');
  const shp = path.join(dir, 'china.shp');
  if (!fs.existsSync(shp)) {
    fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(dir, 'land.zip');
    if (!fs.existsSync(zip)) {
      console.log(`download ${LAND} ...`);
      await download(LAND, zip + '.part');
      fs.renameSync(zip + '.part', zip);
    }
    execFileSync('unzip', ['-o', '-q', zip, '-d', dir]);
    const src = path.join(dir, 'simplified-land-polygons-complete-3857', 'simplified_land_polygons.shp');
    execFileSync(path.join(__dirname, '..', 'node_modules', '.bin', 'mapshaper'), ['-i', src, '-proj', 'wgs84', '-clip', `bbox=${BBOX}`, '-o', shp]);
  }
  return { osm, land: shp, provinces: PROVINCES.filter((p) => isos.includes(p)), extra: EXTRA.filter((p) => isos.includes(p)), cut: CUT, names: NAMES };
};

module.exports = run;
if (require.main === module) run().catch((e) => { console.error(e); process.exit(1); });
