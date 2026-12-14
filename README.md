# @makechart/chinamapadv

中國的全國 ( 省 / 地級 ) 與各省 ( 地級 / 區縣 ) 地圖。由 `@makechart/usmapadv` 移植, 畫法、設定與 usmapadv、twmapadv 相同,
只有地圖的來源與名稱比對不同 ( `src/index.ls` 的 `load-geo` ).

block data `level` 決定畫哪一張 ( 程式、維度與設定裡上層一律叫 `town`、下層 `village`, 與 twmapadv 相同 ):

| level | 上層 / 下層 | 地圖檔 |
| --- | --- | --- |
| `nation` ( 預設 ) | 省 / 地級 | `map/nation.json`: 31 個省級行政區, 不含港澳 |
| `province/<省>` | 地級 / 區縣 | `map/province/<代碼>.json`: 該省自己的等積圓錐投影. 省可以是代碼 ( `44` / `440000` )、ISO ( `CN-GD` / `GD` )、名稱 ( `广东省` / `廣東` / `Guangdong` ) |
| `province/<省>/<地級>` | 該地級 / 它的區縣 | 同上, 只留這個地級 ( 名稱或代碼 ) |

直轄市 ( 北京、天津、上海、重慶 ) 與港澳 ( `province/81`、`province/82` ) 只有區縣一層.


## 資料

| 維度 | 型別 | 說明 |
| --- | --- | --- |
| `town` | N | 全國: 省; 省圖: 地級 ( 直轄市、港澳: 區縣 ). 名稱或代碼, 見下 |
| `village` | N | 全國: 地級; 省圖: 區縣. 空白或 `全省` / `全市` / `合计` 等的那一列就是上層的值 |
| `value` / `size` / `cat` / `parts` | | 同 twmapadv |

名稱比對:

 - 簡繁不拘 ( `广州` = `廣州` ), 省、市、縣等字尾可省略, 民族自治地方可用簡稱 ( `延边`、`黔东南`、`广西` ), 也認得英文名 ( `Guangdong`、`Maoming City` )
 - 下層名稱可以帶上層的名字 ( `广东省广州市` ), 只綁一欄時也認得
 - 下層名稱在整張圖上不重複時, 只有一欄 ( 沒綁上層 ) 也認得
 - 代碼: 統計用區劃代碼, 省 2 碼、地級 4 碼、區縣 6 碼. 6 碼的 `<省>0000`、`<地級>00` 也認得, 9 碼、12 碼的鄉鎮、村代碼取前 6 碼

名稱的寫法由 `label.script` 決定 ( 繁體 `hant`、簡體 `hans`、簡稱 `short`、英文 `en` ), 預設繁體.


## 地圖資料

`tool/map.js` 由 OpenStreetMap 的行政區產生 ( `tool/fetch.js` 下載到 `.cache/` ):

 - 形狀只用 OSM 的區縣 ( admin_level 6 ), 地級與省由區縣合成, 上下層共用 arc
 - OSM 中國的行政界含海域, 用 OSM 的陸地 ( osmdata.openstreetmap.de 的 simplified land polygons ) 裁掉
 - 代碼與簡體名稱對照 [china-division](https://github.com/modood/Administrative-divisions-of-China) ( 統計用區劃代碼 ), 繁體與英文名取自 OSM
 - 直轄市的地級是整個市 ( 代碼 `<省>00` ); 省直轄的縣級單位 ( 仙桃、石河子等 ) 的地級是它自己 ( 6 碼 );
   不設區的地級市 ( 東莞、中山、嘉峪關、儋州 ) 的區縣是它自己 ( `<地級>00` )

界線依 OSM ( 實際控制 ): 不含台灣、金門、馬祖、東沙、太平島、釣魚台; 藏南 ( 阿魯納恰爾邦 ) 不含, 阿克賽欽含.
OSM 的西藏自治區範圍含藏南, 所以另外抓印度的 IN-AR, 內點在裡面的單位不要, 其餘的形狀扣掉它.
三沙市 ( 南海諸島 ) 不在全國與海南省圖裡.

港澳的區沒有官方代碼, 依 china-division 的順序編 ( 例如 `810101` 中西區 ), 路氹填海區沒有代碼.
代碼表 ( 2023 ) 之後新設或 OSM 另設、沒有代碼的單位 ( 深汕特別合作區、和安縣、兩江新區、兵團的墾區等 ) 用 `x<OSM id>`;
兵團的師 ( 第四師 ) 與草湖項目區在全國圖上各自是一個地級.

目前 31 省、369 個地級、2,800 多個區縣 ( 含港澳的區 ), 地圖檔共約 8MB ( 全國 620KB, 各省 100–400KB ).

地圖檔的授權是 ODbL ( © OpenStreetMap contributors ), 程式是 MIT.

    npm run data       # 下載 ( 已有就不重抓 ) 並產生 src/map/
    npm run sample     # 產生範例資料 src/sample/nation.json ( 面積與行政區類型, 只用地圖檔 )
