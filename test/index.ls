# chinamapadv 的 test case ( @makechart/viewer 的 mctest )
# 資料大多來自範例資料 ( dist/sample/nation.json ), 跟 mod.sample 一樣: 全國取地級的列, 單一省取該省區縣的列.
# 以 suite.data 給 ( 不在 steps 裡載入 ), playground 選了 case 就有資料. data 的 function 是同步的, 所以用同步的 XHR
nation = null
load = ->
  if nation => return nation
  x = new XMLHttpRequest!
  x.open \GET, "/assets/lib/#{mctest.info.name}/main/sample/nation.json", false
  x.send!
  if x.status != 200 => throw new Error("範例資料載入失敗: #{x.status}")
  nation := JSON.parse x.responseText

# prov: 省名 ( 繁體, 只取該省的地級與區縣 ), single: 直轄市 / 港澳 ( 只有區縣一層 ), fn: 改資料
sample = (prov, {single, fn} = {}) -> ->
  {head, units, rows} = load!
  if !prov =>
    rows = rows.filter((r) -> !r.2).map (r) -> [r.0, r.1] ++ r.slice 3
    head = [head.0, head.1] ++ head.slice 3
  else
    rows = rows.filter (r) -> r.0 == prov and r.1 and (r.2 or !single)
    n = if single => 2 else 1
    rows = rows.map (r) -> r.slice n
    head = head.slice n
  d =
    raw: rows.map (r) -> Object.fromEntries head.map (h, i) -> [h, r[i]]
    binding: {
      town: {key: head.0}
      value: {key: \指數}
      size: {key: \指數}
      cat: {key: \類型}
    } <<< (if single => {} else {village: {key: head.1}})
  if fn => fn d
  d

# 用地圖上的單位造資料 ( 名稱以外的寫法 ), 值用固定種子的亂數. 預設用下層, upper 時用上層
from-geo = (key, seed = 1, upper = false) -> (c) ->
  r = mctest.random seed
  list = if c.geo.villages.length and !upper => c.geo.villages else c.geo.towns
  raw = list.map (f) -> {key: key(f), val: Math.round(r! * 1000) / 10}
  c.set-raw raw, {town: {key: \key}, value: {key: \val, unit: \%}}

# parse 之後對到幾個單位 ( 名稱比對 )
matched = (n) -> (c) ->
  k = [k for k of c.rec].length
  if k < n => throw new Error("只對到 #k 個單位, 應有 #n 個以上")

# 資料 ( 名稱 ) -> 對到的代碼
match-is = (raw, binding, want) -> [
  (c) -> c.set-raw raw, binding
  (c) ->
    got = Object.fromEntries [[code, r.value] for code, r of c.rec when !r.agg]
    if JSON.stringify(got) != JSON.stringify(want) => throw new Error("對到 #{JSON.stringify got}, 應為 #{JSON.stringify want}")
]

# 點上層的單位 ( 代碼 )
click = (code, shift = false) -> (c, ctx) ->
  n = c.node[code].top
  n.dispatchEvent new MouseEvent(\click, {bubbles: true, shift-key: shift})

click-village = (idx) -> (c, ctx) ->
  n = ctx.root.querySelectorAll('g.unit.village:not([style*=none]) path.top')[idx]
  n.dispatchEvent new MouseEvent(\click, {bubbles: true})

interactions-is = (want) -> (c) ->
  got = JSON.stringify c.interactions!
  if got != JSON.stringify(want) => throw new Error("interactions: #got, 應為 #{JSON.stringify want}")

# 樣式預設集 ( mod.styles ): 直接拿 mod 裡的 config 套, 跟網站一樣只合併部分設定
style = (id) -> (c) ->
  c.config c.mod.styles.find(-> it.id == id).config
  c.resize!
  c.render!

mctest.suite do
  size: [600, 400]
  normalize: [[/tmap-grad-[a-z0-9]+/g, "tmap-grad-x"], [/tmap-clip-[a-z0-9]+/g, "tmap-clip-x"]]
  # 沒指定 data 的 case 是空的 ( 在 steps 裡自己給資料 )
  data:
    empty: {raw: [], binding: {}}
    nation: sample!
    GD: sample \廣東省
    XJ: sample \新疆維吾爾自治區
    SC: sample \四川省
    HI: sample \海南省
    BJ: sample \北京市, {single: true}
    CQ: sample \重慶市, {single: true}
    HK: sample \香港特別行政區, {single: true}
    TW: sample \臺灣
    XZ: sample \西藏自治區
  cases:
    # ---- 全國 ( 預設 level: nation ): 省 > 地級
    * name: "nation", data: \nation
    * name: "nation:cat", config: {color-by: \cat}, data: \nation
    * name: "nation:log", config: {heat: {scale: \log}}, data: \nation
    * name: "nation:hans", config: {label: {script: \hans}}, data: \nation
    * name: "nation:en", config: {label: {script: \en}}, data: \nation
    * name: "nation:prefectures", config: {village: {mode: \all}, border: {village: {width: 0.2}}}, data: \nation
    * name: "nation:cartogram", config: {mode: \cartogram}, data: \nation
    * name: "nation:extrude", config: {extrude: {enabled: true, rotate: \none}}, data: \nation
    * name: "nation:bubble", config: {mode: \bubble}, data: \nation
    * name: "nation:click", data: \nation, steps: [click('44')]
    * name: "nation:zoom", config: {village: {zoom: true}}, data: \nation, steps: [click('62')]
    * name: "nation:interactions", config: {filter-level: \village}, data: \nation, steps: [interactions-is {click: <[town village]>}]
    # 省名寫法: 簡稱 / 英文 / 代碼 ( 2 碼、6 碼 )
    * name: "nation:short", steps: [from-geo((-> it.names.short or it.names.name), 2, true), matched(31)]
    * name: "nation:en-names", steps: [from-geo((-> it.names.en), 2, true), matched(31)]
    * name: "nation:codes", steps: [from-geo((-> "#{it.code}".padEnd(6, '0')), 3), matched(330)]
    # 只有一欄地級名 ( 沒綁省 ): 全國不重複的就認得
    * name: "nation:prefecture-only", steps: [from-geo((-> it.vnames.hant), 4), matched(320)]
    # 簡繁混用、簡稱、帶上層名稱
    * name: "nation:names"
      steps: match-is do
        [{p: \广东, c: \广州市, v: 1}, {p: \廣東省, c: \深圳, v: 2}, {p: \吉林, c: \延边, v: 3}, {p: \Guizhou, c: "黔東南苗族侗族自治州", v: 4}, {p: \湖北省仙桃市, c: '', v: 5}]
        {town: {key: \p}, village: {key: \c}, value: {key: \v}}
        {"4401": 1, "4403": 2, "2224": 3, "5226": 4, "429004": 5}

    * name: "nation:no-attribution", config: {attribution: false}, data: \nation
    # ---- 選用的地區 ( region ): 港澳、台灣、釣魚台、南海諸島
    * name: "nation:taiwan", config: {region: {taiwan: true}}, data: \nation, steps: [matched(390)]
    * name: "nation:hkmo-taiwan", config: {region: {hkmo: true, taiwan: true, diaoyu: true}, village: {mode: \all}}, data: \nation
    * name: "nation:zangnan", config: {region: {zangnan: true}}, data: \nation
    * name: "nation:nanhai", config: {region: {nanhai: true}}, data: \nation
    * name: "nation:taiwan-click", config: {region: {taiwan: true}}, data: \nation, steps: [click('71')]
    # 沒開的地區對不到資料
    * name: "nation:taiwan-off"
      steps: match-is do
        [{p: \台湾省, c: \台北市, v: 1}, {p: \香港, c: '', v: 2}, {p: \广东, c: \广州, v: 3}]
        {town: {key: \p}, village: {key: \c}, value: {key: \v}}
        {"4401": 3}
    * name: "nation:taiwan-names", config: {region: {taiwan: true, hkmo: true}}
      steps: match-is do
        [{p: \台湾省, c: \台北市, v: 1}, {p: \臺灣, c: \高雄, v: 2}, {p: \Taiwan, c: \Kinmen, v: 3}, {p: \香港, c: '', v: 4}]
        {town: {key: \p}, village: {key: \c}, value: {key: \v}}
        {"63000": 1, "64000": 2, "09020": 3, "81": 4}

    # ---- 單一省: 地級 > 區縣
    * name: "province:GD", block: {level: 'province/廣東'}, data: \GD, steps: [matched(120)]
    * name: "province:GD-all", block: {level: 'province/44'}, config: {village: {mode: \all}}, data: \GD
    * name: "province:XJ", block: {level: 'province/CN-XJ'}, config: {heat: {scale: \log}}, data: \XJ
    * name: "province:SC-bubble", block: {level: 'province/sichuan'}, config: {mode: \bubble, village: {mode: \all}}, data: \SC
    * name: "province:HI", block: {level: 'province/海南省'}, data: \HI
    * name: "province:HI-nanhai", block: {level: 'province/海南省'}, config: {region: {nanhai: true}, village: {mode: \all}}, data: \HI
    * name: "province:click", block: {level: 'province/44'}, data: \GD, steps: [click('4403')]
    # 只有一個地級
    * name: "province:prefecture", block: {level: 'province/44/广州'}, config: {village: {mode: \all}}, data: \GD
    # 直轄市 / 港澳: 只有區縣一層
    * name: "province:BJ", block: {level: 'province/北京'}, data: \BJ, steps: [matched(16)]
    * name: "province:CQ", block: {level: 'province/50'}, config: {mode: \cartogram}, data: \CQ
    * name: "province:HK", block: {level: 'province/HK'}, data: \HK
    * name: "province:XZ-zangnan", block: {level: 'province/西藏'}, config: {region: {zangnan: true}, village: {mode: \all}}, data: \XZ
    # 台灣: 縣市 > 鄉鎮
    * name: "province:TW", block: {level: 'province/台灣'}, data: \TW, steps: [matched(380)]
    * name: "province:TW-diaoyu", block: {level: 'province/71'}, config: {region: {diaoyu: true}}, data: \TW
    * name: "province:TW-yilan-diaoyu", block: {level: 'province/TW/宜蘭縣'}, config: {region: {diaoyu: true}, village: {mode: \all}}, data: \TW
    # 樣式: 全國與單一省各一份
    * name: "style:default", data: \nation, steps: [style('default')]
    * name: "style:classes", data: \nation, steps: [style('classes')]
    * name: "style:diverging", data: \nation, steps: [style('diverging')]
    * name: "style:cartogram", data: \nation, steps: [style('cartogram')]
    * name: "style:bubble", data: \nation, steps: [style('bubble')]
    * name: "style:3d", data: \nation, steps: [style('3d')]
    * name: "style:GD-default", block: {level: 'province/44'}, data: \GD, steps: [style('default')]
    * name: "style:GD-classes", block: {level: 'province/44'}, data: \GD, steps: [style('classes')]
    * name: "style:GD-diverging", block: {level: 'province/44'}, data: \GD, steps: [style('diverging')]
    * name: "style:GD-cartogram", block: {level: 'province/44'}, data: \GD, steps: [style('cartogram')]
    * name: "style:GD-bubble", block: {level: 'province/44'}, data: \GD, steps: [style('bubble')]
    * name: "style:GD-3d", block: {level: 'province/44'}, data: \GD, steps: [style('3d')]
    # 網站產縮圖時依序套各樣式 ( 同一張圖 ), 全國地級全開
    * name: "style:prefecture-sequence", data: \nation, config: {village: {mode: \all}}
      steps: <[default classes diverging cartogram bubble 3d]>.map(style)
