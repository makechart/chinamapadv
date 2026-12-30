#!/usr/bin/env node
// 由 OpenStreetMap 的行政區 ( tool/fetch.js 下載, 已有就不重抓 ) 產生地圖檔 ( topojson, 已投影成平面座標 ):
//
//   node --max-old-space-size=8192 tool/map.js [ISO ...]    # 只做這些省 ( 測試用, 例如 CN-GD ), 預設全部
//
//   src/map/nation.json            全國: objects.province / objects.prefecture, 等積圓錐 ( 標準緯線 25°N、47°N )
//   src/map/province/<代碼>.json   各省: objects.prefecture / objects.county, 用該省自己的等積圓錐投影
//   src/map/index.json             省清單與簡繁對照, 圖表用它解析 level 與比對名稱
//
// 只用 OSM 的縣級 ( admin_level 6 ) 形狀; 地級與省由縣合成 ( topojson mergeArcs ), 上下層共用 arc, 界線才對得上.
// 地級與省的形狀只用來判斷每個縣屬於哪裡. 代碼與名稱對照 china-division ( 統計用區劃代碼 ).
//  - 直轄市: 地級就是整個市 ( 代碼 <省>00 )
//  - 省直轄的縣級單位 ( 仙桃、石河子等 ): 地級就是它自己 ( 代碼同縣, 6 碼 )
//  - 不設區的地級市 ( 東莞、中山、嘉峪關、儋州 ): 縣級就是它自己 ( 代碼 <地級>00 )
// OSM 中國的行政界含海域, 用 OSM 的陸地 ( tool/fetch.js ) 裁掉.
// 選用的地區 ( 圖表的 region 設定, 預設不畫 ), properties.extra 標明:
//  - hkmo: 港澳. 全國圖裡的省 ( 地級是整個特區, 同直轄市 ); 另有各自的檔 ( province/81.json, 82.json )
//  - taiwan: 台灣 ( 台澎金馬與東沙、太平島 ). 形狀用 pdmaptw ( 內政部 ), 英文名取自 OSM. 全國圖裡的省, 地級是縣市;
//    另有 province/71.json ( 縣市 / 鄉鎮 )
//  - diaoyu: 釣魚台列嶼 ( pdmaptw 的頭城鎮含它, 拆出來 ). 自成一塊, properties.attach 是開啟時併進的單位
//    ( 全國圖: 台灣 / 宜蘭縣; 台灣圖: 宜蘭縣 / 頭城鎮 )
//  - zangnan: 藏南 ( 阿魯納恰爾邦 ). OSM 西藏各縣的範圍含它, 扣掉的部分 ( 與 IN-AR 的交集 ) 依縣各自一塊,
//    attach 是那個縣 ( 西藏圖 ); 依地級合成的 attach 那個地級 ( 西藏圖的上層、全國圖的下層 ); 全國圖的上層 attach 西藏
//  - nanhai: 南海諸島 ( 三沙市 4603: 西沙區、南沙區 ). OSM 的範圍只含實際控制的島礁 ( 西沙群島, 南沙的永暑、渚碧、美濟 ),
//    裁掉海域後只剩島. 海南省圖裡是一般的地級 / 縣級 ( 帶 extra ); 全國圖的下層是三沙市 ( prov 仍是海南 ),
//    上層另成一塊 nanhai, attach 海南 ( 開啟時併進海南的形狀 ). 兩張圖的投影與比例都只依其他單位, 海南本身不變
const fs = require('fs');
const path = require('path');
const osmtogeojson = require('osmtogeojson');
const mapshaper = require('mapshaper');
const { topology } = require('topojson-server');
const { mergeArcs, quantize, feature } = require('topojson-client');
const { presimplify, simplify, filter, filterAttachedWeight } = require('topojson-simplify');
const pca = require('china-division/dist/pca-code.json');
const hkmo = (({ 台湾省, ...r }) => r)(require('china-division/dist/HK-MO-TW.json'));
const OpenCC = require('opencc-js');
const fetch = require('./fetch');

const out = path.join(__dirname, '..', 'src', 'map');
// 簡化門檻: 寬 1000 的畫面上, 小於這個面積 ( 平方單位 ) 的轉折點拿掉 ( 同 usmapadv )
const MIN_AREA = 0.05;
const QUANT = 1e5;
const MUNICIPALITIES = ['11', '12', '31', '50'];
const SAR = { 'CN-HK': { code: '81', name: '香港特别行政区', hant: '香港特別行政區' }, 'CN-MO': { code: '82', name: '澳门特别行政区', hant: '澳門特別行政區' } };
// 選用的地級: 三沙 ( 南海諸島 )
const NANHAI = '4603';
const NANHAI_P = { name: '南海诸岛', hant: '南海諸島', en: 'South China Sea Islands', extra: 'nanhai' };
const R = 6371.0088;
const TW = { code: '71', iso: 'CN-TW', name: '台湾', hant: '臺灣', en: 'Taiwan', alias: ['台湾省', '台湾地区'] };
const DIAOYU = { name: '钓鱼台列屿', hant: '釣魚臺列嶼', en: 'Diaoyutai Islands' };
const ZANGNAN = { name: '藏南', hant: '藏南', en: 'South Tibet', extra: 'zangnan' };

// 民族自治地方的簡稱: 去掉「<民族>族...自治州」, 其餘去掉省、市、縣等字尾
const ETHNIC = '汉|蒙古|回|藏|维吾尔|苗|彝|壮|布依|朝鲜|满|侗|瑶|白|土家|哈尼|哈萨克|傣|黎|傈僳|佤|畲|高山|拉祜|水|东乡|纳西|景颇|柯尔克孜|土|达斡尔|仫佬|羌|布朗|撒拉|毛南|仡佬|锡伯|阿昌|普米|塔吉克|怒|乌孜别克|俄罗斯|鄂温克|德昂|保安|裕固|京|塔塔尔|独龙|鄂伦春|赫哲|门巴|珞巴|基诺';
const shortName = (s) => {
  const a = s.replace(new RegExp(`((${ETHNIC})族)+(自治区|自治州|自治县|自治旗)$`), '');
  if (a !== s && a.length >= 2) return a;
  const b = s.replace(/(特别行政区|自治区|自治州|自治县|自治旗|林区|特区|地区|省|市|盟|县|区|旗)$/, '');
  return b.length >= 2 ? b : s;
};

// ---------------------------------------------------------------- 幾何 ( 經緯度上的平面計算, 只用來判斷包含 )
const polysOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
const ringArea = (r) => {
  let a = 0;
  for (let i = 0, n = r.length - 1; i < n; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return a / 2;
};
const bbox = (g) => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polysOf(g)) for (const [x, y] of p[0]) {
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  }
  return b;
};
const inRings = (pt, rings) => {
  let c = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const contains = (u, pt) => {
  const b = u.bbox;
  if (pt[0] < b[0] || pt[0] > b[2] || pt[1] < b[1] || pt[1] > b[3]) return false;
  return polysOf(u.geom).some((p) => inRings(pt, p));
};
// 一定在形狀裡的點: 最大那塊的水平中線上, 最寬一段的中點
const innerPoint = (g) => {
  const p = polysOf(g).reduce((a, p) => (Math.abs(ringArea(p[0])) > Math.abs(ringArea(a[0])) ? p : a));
  const ys = p[0].map((c) => c[1]);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2 + 1e-9;
  const xs = [];
  for (const r of p) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y)) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
  }
  xs.sort((a, b) => a - b);
  let best = [p[0][0][0], 0];
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > best[1]) best = [(xs[i] + xs[i + 1]) / 2, xs[i + 1] - xs[i]];
  return [best[0], y];
};
// d3 的方向: 外框順時針 ( 經緯度上有號面積為負 ), 洞逆時針
const rewind = (g) => {
  const fix = (p) => p.map((r, i) => ((ringArea(r) < 0) === (i === 0) ? r : r.slice().reverse()));
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: fix(g.coordinates) };
  return { type: 'MultiPolygon', coordinates: g.coordinates.map(fix) };
};
const projectGeom = (g, p) => {
  const ring = (r) => r.map((c) => p(c));
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: g.coordinates.map(ring) };
  return { type: 'MultiPolygon', coordinates: g.coordinates.map((s) => s.map(ring)) };
};
const eachCoord = (g, cb) => { for (const poly of polysOf(g)) for (const r of poly) for (const c of r) cb(c); };

// ---------------------------------------------------------------- 讀 OSM
// 中文名稱: 只取漢字的部分 ( 有些名稱另帶傈僳文等 ). 澳門的堂區名稱帶括號 ( 嘉模堂区（氹仔） ), 去掉
const cjk = (s) => ((s || '').replace(/[（(].*?[）)]/g, '').match(/[\u3400-\u9fff]+/) || [''])[0];
const readOsm = (dir, isos) => {
  const units = new Map();
  for (const iso of isos) {
    const geo = osmtogeojson(JSON.parse(fs.readFileSync(path.join(dir, `${iso}.json`))));
    for (const f of geo.features) {
      if (!/^relation\//.test(f.id) || units.has(f.id)) continue;
      if (!['Polygon', 'MultiPolygon'].includes(f.geometry && f.geometry.type)) continue;
      const t = f.properties;
      units.set(f.id, {
        id: f.id, level: +t.admin_level, iso: t['ISO3166-2'], ref: t['ref:admin:CN'] || t.division_code || '',
        name: cjk(t['name:zh-Hans']) || cjk(t['name:zh']) || cjk(t.name) || t.name, hant: cjk(t['name:zh-Hant']), en: t['name:en'] || '',
        geom: rewind(f.geometry)
      });
    }
  }
  for (const u of units.values()) u.bbox = bbox(u.geom);
  return [...units.values()];
};

// ---------------------------------------------------------------- 代碼
// china-division: 省 2 碼 / 地級 4 碼 / 縣級 6 碼. 直轄市的地級是「市辖区」「县」, 省直轄的是「省直辖县级行政区划」
const codeBook = () => {
  const prov = {};
  for (const p of pca) {
    const pref = {};
    const county = {};
    for (const c of p.children) {
      if (!/^(市辖区|县|省直辖县级行政区划|自治区直辖县级行政区划)$/.test(c.name)) pref[c.code] = c.name;
      for (const a of c.children) county[a.code] = { name: a.name, pref: c.code };
    }
    prov[p.code] = { name: p.name, pref, county };
  }
  return prov;
};
const findByName = (dict, name) => {
  const hit = Object.entries(dict).filter(([, v]) => (v.name || v) === name);
  if (hit.length === 1) return hit[0][0];
  const s = shortName(name);
  const hit2 = Object.entries(dict).filter(([, v]) => shortName(v.name || v) === s);
  return hit2.length === 1 ? hit2[0][0] : null;
};

// ---------------------------------------------------------------- 地圖檔
// 範圍不含南海諸島 ( 選用, 離主體很遠 ): 其他單位的座標才不會因為開放這個選項而改變
const scale1000 = (fc) => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of fc.features) if (f.properties.extra !== 'nanhai') eachCoord(f.geometry, ([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
  const k = 1000 / (x1 - x0);
  for (const f of fc.features) eachCoord(f.geometry, (c) => { c[0] = (c[0] - x0) * k; c[1] = (c[1] - y0) * k; });
};
// features ( 已投影 ) 為下層 lower, 依 group(props) 合成上層 upper, 上層的 properties 由 upperProps(code, props[]) 給
const build = ({ features, lower, upper, group, upperProps, file }) => {
  const fc = { type: 'FeatureCollection', features };
  scale1000(fc);
  let topo = topology({ [lower]: fc });
  topo = presimplify(topo);
  topo = simplify(topo, MIN_AREA);
  // 南海諸島 ( 選用 ) 的島都很小, 全國圖的比例下會被濾掉: 它們的環一律留著 ( 畫出來是小點, 位置是對的 )
  const nanhaiArcs = new Set();
  const arcsOf = (a) => (Array.isArray(a) ? a.forEach(arcsOf) : nanhaiArcs.add(a < 0 ? ~a : a));
  for (const g of topo.objects[lower].geometries) if (g.properties.extra === 'nanhai') arcsOf(g.arcs);
  const small = filterAttachedWeight(topo, MIN_AREA * 4);
  topo = filter(topo, (ring, interior) => ring.some((a) => nanhaiArcs.has(a < 0 ? ~a : a)) || small(ring, interior));
  topo = quantize(topo, QUANT);
  const geoms = topo.objects[lower].geometries;
  // 簡化後消失的單位: 選用的 ( 全國圖上的釣魚台 ) 拿掉, 其他的不行
  const gone = (g) => !g.type || !g.arcs || !g.arcs.length;
  const lost = geoms.filter((g) => gone(g) && !g.properties.extra).map((g) => `${g.properties.code} ${g.properties.name}`);
  if (lost.length) throw new Error(`${file}: lost in simplification: ${lost.join(', ')}`);
  topo.objects[lower].geometries = geoms.filter((g) => !gone(g));
  const by = {};
  for (const g of topo.objects[lower].geometries) (by[group(g.properties)] = by[group(g.properties)] || []).push(g);
  topo.objects[upper] = {
    type: 'GeometryCollection',
    geometries: Object.entries(by).map(([code, gs]) => ({ ...mergeArcs(topo, gs), properties: upperProps(code, gs.map((g) => g.properties)) }))
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(topo));
  return fs.statSync(file).size;
};

// 下層合成上層 ( 未投影, 給全國圖用 ): 縣 -> 地級
const dissolve = (features, group, props) => {
  const topo = topology({ c: { type: 'FeatureCollection', features } });
  const by = {};
  for (const g of topo.objects.c.geometries) (by[group(g.properties)] = by[group(g.properties)] || []).push(g);
  return Object.entries(by).map(([code, gs]) => ({
    type: 'Feature', properties: props(code, gs.map((g) => g.properties)), geometry: feature(topo, mergeArcs(topo, gs)).geometry
  }));
};

// 台灣: pdmaptw 的鄉鎮 ( 經緯度 ), 縣市由鄉鎮合成. 名稱: 繁體用 pdmaptw 的, 簡體由 OpenCC 轉, 英文取自 OSM
// ( 縣市比對名稱; 鄉鎮 ( OSM 的 admin_level 7 或 8 ) 比對名稱, 同名的取中心點最近的 ). 頭城鎮在東經 123 度以東的部分是釣魚台列嶼, 拆出來
const taiwan = (src, d3) => {
  const dir = path.dirname(require.resolve('pdmaptw/package.json'));
  const topo = JSON.parse(fs.readFileSync(path.join(dir, 'town.topo.json')));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'town.meta.json')));
  const hans = OpenCC.Converter({ from: 'tw', to: 'cn' });
  const osm = JSON.parse(fs.readFileSync(path.join(src.osm, 'TW-names.json'))).elements.map((e) => e.tags && { ...e.tags, pt: e.center && [e.center.lon, e.center.lat] }).filter(Boolean);
  const same = (t, hant) => [t.name, t['name:zh-Hant'], t['name:zh-TW'], t.alt_name].some((n) => n && n.replace(/台/g, '臺') === hant.replace(/台/g, '臺'));
  const garea = (g) => Math.round(d3.geoArea(g) * R * R);
  const counties = feature(topo, topo.objects.county).features.map((f) => {
    const geom = rewind(f.geometry);
    const hant = meta.name[f.properties.c];
    const o = osm.find((t) => t.admin_level === '4' && same(t, hant)) || {};
    const name = hans(hant);
    const short = name.replace(/[县市]$/, '');
    return { code: f.properties.code, hant, name, en: (o['name:en'] || '').replace(/ (County|City)$/, ''), short, prov: TW.code, geom, bbox: bbox(geom) };
  });
  const towns = [];
  let diaoyu = null;
  for (const f of feature(topo, topo.objects.pdmaptw).features) {
    const p = f.properties;
    const c = counties.find((c) => c.code === p.code.slice(0, 5));
    const hant = meta.name[p.t];
    let geom = rewind(f.geometry);
    if (c.hant === '宜蘭縣' && hant === '頭城鎮') {
      const ps = polysOf(geom);
      const east = ps.filter((q) => q[0][0][0] > 123);
      geom = { type: 'MultiPolygon', coordinates: ps.filter((q) => !east.includes(q)) };
      diaoyu = { geom: { type: 'MultiPolygon', coordinates: east }, county: c.code, town: p.code };
    }
    const pt = innerPoint(geom);
    const near = (t) => (t.pt ? Math.hypot(t.pt[0] - pt[0], t.pt[1] - pt[1]) : Infinity);
    const o = osm.filter((t) => ['7', '8'].includes(t.admin_level) && same(t, hant)).sort((a, b) => near(a) - near(b))[0] || {};
    towns.push({ code: p.code, hant, name: hans(hant), en: o['name:en'] || '', pref: c.code, prov: TW.code, geom, area: garea(geom) });
  }
  if (!diaoyu || !polysOf(diaoyu.geom).length) throw new Error('taiwan: 釣魚台列嶼 not found in 頭城鎮');
  diaoyu.area = garea(diaoyu.geom);
  return { counties, towns, diaoyu };
};

const sum = (a, k) => a.reduce((s, p) => s + (p[k] || 0), 0);

(async () => {
  const d3 = await import('d3-geo');
  const src = await fetch(...(process.argv.length > 2 ? [process.argv.slice(2)] : []));
  const book = codeBook();
  // 港澳的區: 代碼表 ( china-division 的 HK-MO-TW ) 沒有代碼, 依它的順序編 <特區><區域 2 碼><區 2 碼> ( 非官方 ).
  // OSM 的花王堂区就是圣安多尼堂区
  const sarBook = {};
  Object.entries(hkmo).forEach(([sar, areas]) => {
    const code = Object.values(SAR).find((v) => v.name === sar).code;
    sarBook[code] = {};
    Object.values(areas).forEach((ds, i) => ds.forEach((d, j) => { sarBook[code][cjk(d)] = `${code}${String(i + 1).padStart(2, '0')}${String(j + 1).padStart(2, '0')}`; }));
  });
  sarBook['82']['花王堂区'] = sarBook['82']['圣安多尼堂区'];
  const units = readOsm(src.osm, [...src.provinces, ...src.extra, ...src.cut]);
  // 依實際控制扣掉的地區 ( 藏南 ): 內點在裡面的單位不要, 其餘的形狀扣掉它
  const cuts = units.filter((u) => src.cut.includes(u.iso));
  const isCut = (u) => cuts.some((c) => contains(c, u.pt));
  console.log(`osm: ${units.length} relations`);

  // 省
  const provs = [];
  for (const iso of [...src.provinces, ...src.extra]) {
    const u = units.find((u) => u.iso === iso && u.level <= 4);
    if (!u) throw new Error(`province not found: ${iso}`);
    const code = SAR[iso] ? SAR[iso].code : findByName(book, u.name);
    if (!code) throw new Error(`province code not found: ${iso} ${u.name}`);
    provs.push({ ...u, code, name: SAR[iso] ? SAR[iso].name : book[code].name, hant: SAR[iso] ? SAR[iso].hant : u.hant, sar: !!SAR[iso] });
  }
  // 省界含海域, 會跟鄰省的沿海縣重疊 ( 福鼎在浙江的海域裡 ): 落在好幾省時, 取代碼表裡有這個名稱的
  const provOf = (u) => {
    const ps = provs.filter((p) => contains(p, u.pt));
    if (ps.length < 2) return ps[0];
    return ps.find((p) => book[p.code] && (u.level === 5 ? findByName(book[p.code].pref, u.name) : findByName(book[p.code].county, u.name))) || ps[0];
  };
  for (const u of units) if (u.level >= 5) u.pt = innerPoint(u.geom);

  // 地級 ( admin 5 ) 與縣級 ( admin 6 ), 依內點歸到省、地級
  const prefs = [];
  const leaves = [];
  let cutN = 0;
  for (const u of units) {
    if (u.level < 5 || src.cut.includes(u.iso)) continue;
    if (isCut(u)) { cutN++; continue; }
    const p = provOf(u);
    if (!p) continue;
    u.prov = p.code;
    (u.level === 5 ? prefs : leaves).push(u);
  }
  const log = [];
  for (const u of prefs) {
    const b = book[u.prov];
    u.code = (b && findByName(b.pref, u.name)) || (/^\d{4}/.test(u.ref) && b && b.pref[u.ref.slice(0, 4)] ? u.ref.slice(0, 4) : null);
    // 沒有代碼的 ( 兵團的師等 ) 用 x<OSM id>, 底下沒代碼的單位 ( 墾區 ) 歸到它
    if (!u.code) { log.push(`prefecture without code: ${u.prov} ${u.name}`); u.code = `x${u.id.replace(/\D/g, '')}`; }
  }
  for (const u of leaves) {
    // 兵團的師、雄安新区等 OSM 另設的地級 ( 沒有代碼 ) 跟一般的地級重疊, 優先歸到有代碼的
    const inside = prefs.filter((p) => p.prov === u.prov && contains(p, u.pt));
    const pref = inside.some((p) => !/^x/.test(p.code)) ? inside.filter((p) => !/^x/.test(p.code)) : inside;
    u.parent = pref.length ? pref.reduce((a, b) => (Math.abs(ringArea(polysOf(a.geom)[0][0])) < Math.abs(ringArea(polysOf(b.geom)[0][0])) ? a : b)) : null;
    if (sarBook[u.prov]) {
      u.code = sarBook[u.prov][u.name] || null;
      if (!u.code) { log.push(`district without code: ${u.prov} ${u.name}`); u.code = `x${u.id.replace(/\D/g, '')}`; }
      continue;
    }
    const b = book[u.prov] || { county: {} };
    const inPref = u.parent ? Object.fromEntries(Object.entries(b.county).filter(([, v]) => v.pref === u.parent.code)) : {};
    u.code = findByName(inPref, u.name) || (/^\d{6}$/.test(u.ref) && b.county[u.ref] ? u.ref : null) || findByName(b.county, u.name);
    // 三沙的區 ( 2020 設 ) 不在代碼表裡, 用 OSM 的代碼 ( 460302 西沙區、460303 南沙區 )
    if (!u.code && u.parent && u.parent.code === NANHAI && /^\d{6}$/.test(u.ref)) u.code = u.ref;
    if (!u.code) { log.push(`county without code: ${u.prov} ${u.parent ? u.parent.name : '-'} ${u.name}`); u.code = `x${u.id.replace(/\D/g, '')}`; }
  }
  // 沒有縣的地級 ( 不設區的市 ) 自己當縣
  for (const p of prefs) {
    if (/^x/.test(p.code) || leaves.some((u) => u.parent === p)) continue;
    leaves.push({ ...p, level: 6, parent: p, code: `${p.code}00` });
  }
  // 地級代碼: 代碼表裡的上層 ( 雄安新区等 OSM 另設的地級不算 ), 對不到代碼的用所在的地級; 直轄市用 <省>00, 省直轄的用自己
  for (const u of leaves) {
    const b = book[u.prov] || { pref: {} };
    u.pref = MUNICIPALITIES.includes(u.prov) || SAR[provs.find((p) => p.code === u.prov).iso] ? `${u.prov}00`
      : b.pref[u.code.slice(0, 4)] ? u.code.slice(0, 4)
      : u.parent && u.parent.code ? u.parent.code
      : u.code;
    if (u.pref === u.code && !MUNICIPALITIES.includes(u.prov) && !/^x/.test(u.code) && u.code.slice(2, 4) !== '90') log.push(`county outside any prefecture: ${u.code} ${u.name}`);
  }
  // 沒有代碼的單位疊在有代碼的區縣上 ( 兵團的墾區、兩江新區等 ): 不要. 只有沒跟別人重疊的 ( 深汕、新設的縣 ) 留下
  const coded = leaves.filter((u) => !/^x/.test(u.code));
  const overlap = leaves.filter((u) => /^x/.test(u.code) && coded.some((c) => c.prov === u.prov && contains(c, u.pt)));
  for (const u of overlap) log.push(`overlapping, dropped: ${u.prov} ${u.name}`);
  const keep = leaves.filter((u) => !overlap.includes(u));
  for (const u of keep) if (u.pref === NANHAI) u.extra = 'nanhai';
  const dup = {};
  for (const u of keep) (dup[u.code] = dup[u.code] || []).push(u);
  for (const [c, us] of Object.entries(dup)) if (us.length > 1) log.push(`duplicated code ${c}: ${us.map((u) => u.name).join(' / ')}`);

  // 裁掉海域
  const raw = { type: 'FeatureCollection', features: keep.map((u) => ({ type: 'Feature', properties: { id: u.id }, geometry: u.geom })) };
  const cut = { type: 'FeatureCollection', features: cuts.map((u) => ({ type: 'Feature', properties: {}, geometry: u.geom })) };
  const clipped = await mapshaper.applyCommands(`-i raw.json -clip ${src.land} remove-slivers -erase cut.json remove-slivers -o format=geojson out.json`, { 'raw.json': raw, 'cut.json': cut });
  const cgeo = Object.fromEntries(JSON.parse(clipped['out.json']).features.filter((f) => f.geometry).map((f) => [f.properties.id, rewind(f.geometry)]));
  const garea = (g) => d3.geoArea(g) * R * R;
  // 藏南 ( 選用 ): IN-AR 的範圍. OSM 西藏的縣大多不含它, 所以依印度的區 ( admin_level 5, 不含 OSM 另有的山南市 ) 切開,
  // 每塊歸到最近的西藏的縣 ( 內點到縣界頂點的距離 )
  const tibet = provs.find((p) => p.iso === 'CN-XZ');
  const districts = units.filter((u) => u.level === 5 && !src.cut.includes(u.iso) && isCut(u) && !findByName(book[tibet.code].pref, u.name));
  const zraw = { type: 'FeatureCollection', features: districts.map((u) => ({ type: 'Feature', properties: { id: u.id }, geometry: u.geom })) };
  const zclip = await mapshaper.applyCommands('-i raw.json -clip cut.json remove-slivers -o format=geojson out.json', { 'raw.json': zraw, 'cut.json': cut });
  // 區沒涵蓋到的部分 ( 各自一塊 ) 也一樣歸到最近的縣
  const zrest = await mapshaper.applyCommands('-i cut.json -erase raw.json remove-slivers -explode -o format=geojson geojson-type=FeatureCollection out.json', { 'raw.json': zraw, 'cut.json': cut });
  const near = keep.filter((u) => u.prov === tibet.code);
  const dist = (pt, u) => { let d = Infinity; eachCoord(u.geom, ([x, y]) => { d = Math.min(d, Math.hypot(x - pt[0], y - pt[1])); }); return d; };
  const zparts = [...JSON.parse(zclip['out.json']).features, ...JSON.parse(zrest['out.json']).features].filter((f) => f.geometry).map((f) => {
    const geom = rewind(f.geometry);
    const pt = innerPoint(geom);
    return { geom, u: near.reduce((a, b) => (dist(pt, a) <= dist(pt, b) ? a : b)) };
  });
  const zangnan = dissolve(zparts.map((z) => ({ type: 'Feature', properties: { code: z.u.code }, geometry: z.geom })), (p) => p.code, (code) => ({ code }))
    .map((f) => ({ u: keep.find((u) => u.code === f.properties.code), geom: rewind(f.geometry), area: Math.round(garea(f.geometry)) }));
  for (const z of zangnan) log.push(`zangnan: ${z.u.code} ${z.u.name} ${z.area}km²`);
  for (const u of keep) {
    const a0 = garea(u.geom);
    const g = cgeo[u.id];
    const a1 = g ? garea(g) : 0;
    // 陸地檔沒有的小島 ( 整個縣都被裁掉 ) 用原本的形狀. 海島縣的範圍大多是海, 陸地只佔一點是正常的 ( 長海縣約 2% )
    if (!a1) { log.push(`kept unclipped: ${u.code} ${u.name}`); u.land = u.geom; }
    else u.land = g;
    if (a1 && a1 < a0 * 0.1) log.push(`mostly sea ( ${(a1 / a0 * 100).toFixed(1)}% land, ${Math.round(a1)}km² ): ${u.code} ${u.name}`);
    u.area = Math.round(garea(u.land));
  }

  // 名稱: 簡體用代碼表的 ( 有對到時 ), 繁體用 OSM 的; 簡繁對照由同一個名稱的兩種寫法逐字取得
  const t2s = {};
  const pair = (s, t) => { if (s && t && s.length === t.length) for (let i = 0; i < s.length; i++) if (s[i] !== t[i]) t2s[t[i]] = s[i]; };
  for (const u of [...provs, ...prefs, ...keep]) pair(u.name, u.hant);
  // 代碼表的簡體名稱與 OSM 不同 ( 改名 ) 時, 繁體由對照表反查
  const s2t = {};
  for (const [t, c] of Object.entries(t2s)) if (!s2t[c]) s2t[c] = t;
  const toHant = (s) => s.replace(/./g, (c) => s2t[c] || c);
  const nm = (u, name) => ({ name: name || u.name, hant: name && name !== u.name ? toHant(name) : u.hant || toHant(u.name), en: u.en });
  const withShort = (n) => ({ ...n, ...(shortName(n.name) !== n.name ? { short: shortName(n.name) } : {}) });
  const props = (u) => {
    const c = (book[u.prov] || { county: {} }).county[u.code];
    return { code: u.code, ...withShort(nm(u, c && c.name)), pref: u.pref, prov: u.prov, area: u.area, ...(u.extra ? { extra: u.extra } : {}) };
  };
  // 地級: 直轄市與港澳是整個省, 有 OSM 地級的用它, 只在代碼表裡的用代碼表的名稱, 省直轄的是縣自己
  const prefInfo = {};
  for (const u of keep) {
    if (prefInfo[u.pref]) continue;
    const p = provs.find((p) => p.code === u.prov);
    const bp = (book[u.prov] || { pref: {} }).pref[u.pref];
    const o = prefs.find((q) => q.prov === u.prov && q.code === u.pref);
    const n = u.pref === `${u.prov}00` ? { name: p.name, hant: p.hant || toHant(p.name), en: p.en }
      : o ? nm(o, bp)
      : bp ? { name: bp, hant: toHant(bp), en: '' }
      : nm(u, ((book[u.prov] || { county: {} }).county[u.code] || {}).name);
    prefInfo[u.pref] = { code: u.pref, ...withShort(n), prov: u.prov };
  }
  const provInfo = Object.fromEntries(provs.map((p) => [p.code, {
    code: p.code, iso: p.iso, name: p.name, hant: p.hant || p.name, en: p.en, ...(shortName(p.name) !== p.name ? { short: shortName(p.name) } : {})
  }]));

  // 台灣 ( 選用, 見檔頭 ). 簡繁對照也加進它的名稱
  const tw = taiwan(src, d3);
  for (const u of [TW, DIAOYU, ...tw.counties, ...tw.towns]) pair(u.name, u.hant);
  const twCounty = Object.fromEntries(tw.counties.map(({ geom, bbox, ...c }) => [c.code, { ...c, area: sum(tw.towns.filter((t) => t.pref === c.code), 'area') }]));
  const twProps = ({ geom, ...u }) => u;
  const dyProps = (level, attach) => ({ code: level === 'upper' ? 'diaoyu' : 'diaoyu.v', ...DIAOYU, extra: 'diaoyu', attach, area: tw.diaoyu.area });

  const sizes = {};
  // 全國: 地級由縣合成, 再投影、簡化, 省由地級合成. 港澳、台灣、釣魚台是選用的 ( extra )
  const albers = d3.geoConicEqualArea().rotate([-105, 0]).center([0, 35]).parallels([25, 47]).scale(1000).translate([0, 0]);
  const isSar = (code) => provs.find((p) => p.code === code).sar;
  const prefFeatures = dissolve(
    keep.map((u) => ({ type: 'Feature', properties: props(u), geometry: u.land })),
    (p) => p.pref,
    (code, ps) => ({ ...prefInfo[code], area: sum(ps, 'area'), ...(isSar(ps[0].prov) ? { extra: 'hkmo' } : code === NANHAI ? { extra: 'nanhai' } : {}) })
  );
  const twFeatures = dissolve(
    tw.towns.map((u) => ({ type: 'Feature', properties: twProps(u), geometry: u.geom })),
    (p) => p.pref,
    (code) => ({ ...twCounty[code], extra: 'taiwan' })
  );
  const dyFeature = { type: 'Feature', properties: { ...dyProps('lower', tw.diaoyu.county), prov: 'diaoyu' }, geometry: tw.diaoyu.geom };
  // 藏南: 縣 -> 地級 ( attach 地級 ), 全國圖上層的 attach 西藏
  const zCounty = zangnan.map((z) => ({ type: 'Feature', properties: { ...ZANGNAN, code: `zangnan.${z.u.code}`, attach: z.u.code, pref: `zangnan.${z.u.pref}`, prov: 'zangnan', area: z.area }, geometry: z.geom }));
  const zPref = dissolve(zCounty, (p) => p.pref, (code, ps) => ({ ...ZANGNAN, code, attach: code.slice(8), prov: 'zangnan', area: sum(ps, 'area') }));
  const zTibet = zangnan.length ? zangnan[0].u.prov : null;
  sizes.nation = build({
    features: [...prefFeatures, ...twFeatures, dyFeature, ...zPref].map((f) => ({ ...f, geometry: projectGeom(f.geometry, albers) })),
    lower: 'prefecture', upper: 'province', group: (p) => (p.extra === 'nanhai' ? 'nanhai' : p.prov),
    upperProps: (code, ps) => code === TW.code ? { ...TW, extra: 'taiwan', area: sum(ps, 'area') }
      : code === 'nanhai' ? { ...NANHAI_P, code, attach: ps[0].prov, area: sum(ps, 'area') }
      : code === 'diaoyu' ? dyProps('upper', TW.code)
      : code === 'zangnan' ? { ...ZANGNAN, code, attach: zTibet, area: sum(ps, 'area') }
      : { ...provInfo[code], area: sum(ps, 'area'), ...(isSar(code) ? { extra: 'hkmo' } : {}) },
    file: path.join(out, 'nation.json')
  });

  // 各省 ( 含港澳 ): 等積圓錐, 標準緯線取範圍的 1/6 與 5/6
  const index = [];
  for (const p of provs) {
    const us = keep.filter((u) => u.prov === p.code);
    const zs = zCounty.filter((f) => keep.find((u) => u.code === f.properties.attach).prov === p.code);
    let [a0, b0, a1, b1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const u of us) if (!u.extra) eachCoord(u.land, ([x, y]) => { a0 = Math.min(a0, x); a1 = Math.max(a1, x); b0 = Math.min(b0, y); b1 = Math.max(b1, y); });
    const lc = (a0 + a1) / 2, pc = (b0 + b1) / 2, d = b1 - b0;
    const proj = d3.geoConicEqualArea().rotate([-lc, 0]).center([0, pc]).parallels([b0 + d / 6, b1 - d / 6]).scale(1000).translate([0, 0]);
    sizes[p.code] = build({
      features: [
        ...us.map((u) => ({ type: 'Feature', properties: props(u), geometry: u.land })),
        ...zs.map((f) => ({ ...f, properties: { ...f.properties, prov: p.code } }))
      ].map((f) => ({ ...f, geometry: projectGeom(f.geometry, proj) })),
      lower: 'county', upper: 'prefecture', group: (q) => q.pref,
      upperProps: (code, ps) => /^zangnan\./.test(code) ? { ...ZANGNAN, code, attach: code.slice(8), area: sum(ps, 'area') }
        : { ...prefInfo[code], area: sum(ps, 'area'), ...(code === NANHAI ? { extra: 'nanhai' } : {}) },
      file: path.join(out, 'province', `${p.code}.json`)
    });
    index.push({ ...provInfo[p.code], ...(MUNICIPALITIES.includes(p.code) ? { municipality: true } : {}), ...(p.sar ? { sar: true } : {}) });
  }
  // 台灣: 縣市 / 鄉鎮, 頭城鎮拆出的釣魚台自成一塊
  const twProj = d3.geoConicEqualArea().rotate([-121, 0]).center([0, 23.7]).parallels([22.5, 25]).scale(1000).translate([0, 0]);
  sizes[TW.code] = build({
    features: [
      ...tw.towns.map((u) => ({ type: 'Feature', properties: twProps(u), geometry: u.geom })),
      { type: 'Feature', properties: { ...dyProps('lower', tw.diaoyu.town), pref: 'diaoyu', prov: TW.code }, geometry: tw.diaoyu.geom }
    ].map((f) => ({ ...f, geometry: projectGeom(f.geometry, twProj) })),
    lower: 'county', upper: 'prefecture', group: (q) => q.pref,
    upperProps: (code) => code === 'diaoyu' ? dyProps('upper', tw.diaoyu.county) : twCounty[code],
    file: path.join(out, 'province', `${TW.code}.json`)
  });
  // reach: 地圖範圍只框離主體 0.6 倍對角線內的島 ( 金馬、澎湖, 不含東沙、太平島; 圖表的 mod )
  index.push({ ...TW, extra: 'taiwan', reach: 0.6 });
  index.sort((a, b) => a.code.localeCompare(b.code));
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({
    source: '© OpenStreetMap contributors',
    taiwan: '內政部國土測繪中心',
    date: new Date().toISOString().slice(0, 10),
    provinces: index,
    t2s: Object.entries(t2s).map(([t, s]) => t + s).join('')
  }));

  const kb = (n) => `${(n / 1024).toFixed(0)}KB`;
  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  const top = Object.entries(sizes).filter(([k]) => k !== 'nation').sort((a, b) => b[1] - a[1]).slice(0, 3);
  for (const l of log) console.log(l);
  console.log(`${keep.length} counties ( ${cutN} cut ), ${Object.keys(prefInfo).length} prefectures; nation ${kb(sizes.nation)}; ${index.length} provinces, largest ${top.map(([k, v]) => `${k} ${kb(v)}`).join(', ')}; total ${kb(total)}`);
})().catch((e) => { console.error(e); process.exit(1); });
