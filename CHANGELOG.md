# Change Logs

## v0.0.2

 - fix bug: rings that topojson pads to 4 points end with the same point object as they start, which was rescaled twice and flew off - long stray edges on some regions ( e.g. the nation map with prefectures ). snapshots updated


## v0.0.1

 - init release: ported from `@makechart/usmapadv`. nation map ( province / prefecture ) and province maps ( prefecture / county ), from OpenStreetMap ( ODbL )
 - optional areas ( `region` ): Hong Kong and Macau, Taiwan ( from pdmaptw ), the Diaoyutai Islands, South Tibet; Taiwan map ( `province/71` )
 - `attribution`: data source at the bottom right, on by default
 - sample data: a made-up index ( seeded normal random numbers ) besides area and type
