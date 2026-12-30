# Change Logs

## v0.0.5

 - new `region.nanhai` ( default off ): the South China Sea islands under PRC control ( Sansha: the Paracel Islands, and Fiery Cross, Subi and Mischief Reefs in the Spratlys, 13 islands ) as part of Hainan, on the nation map ( merged into Hainan; Sansha as a prefecture when expanded ) and the Hainan map ( prefecture Sansha, districts Xisha / Nansha, codes 460302 / 460303 ). The map extends south to include them. Islands smaller than 8px on screen get a thick outline in their own color, so they show as dots ( no-data ones with a darker rim ). No nine-dash line, no inset
 - map files rebuilt: land polygons now reach 3°N; other regions only have rings starting at other points and slightly different quantization ( within 0.03px on screen )

## v0.0.4

 - the color bar's cell widens to fit its labels, so long ones ( a value with its unit, e.g. `9.03k人/km²` ) are no longer cut off on the right


## v0.0.3

 - `palette` declares `inactive` rules for the editor: when regions are colored by value ( `color-by` value, or auto with a value field ) and not drawn as pies, the palette has no effect and the editor points to `heat.sequential` / `heat.diverging` instead


## v0.0.2

 - fix bug: rings that topojson pads to 4 points end with the same point object as they start, which was rescaled twice and flew off - long stray edges on some regions ( e.g. the nation map with prefectures ). snapshots updated


## v0.0.1

 - init release: ported from `@makechart/usmapadv`. nation map ( province / prefecture ) and province maps ( prefecture / county ), from OpenStreetMap ( ODbL )
 - optional areas ( `region` ): Hong Kong and Macau, Taiwan ( from pdmaptw ), the Diaoyutai Islands, South Tibet; Taiwan map ( `province/71` )
 - `attribution`: data source at the bottom right, on by default
 - sample data: a made-up index ( seeded normal random numbers ) besides area and type
