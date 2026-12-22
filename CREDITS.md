
## Panorama viewer

`src/pano.js` and `src/audio.js` use no third-party code or audio. The panoramas in `dev/sample/` are test
material for `dev/pano.html` only; each was resized and re-encoded to WebP.

| File | Author | License | Source |
|---|---|---|---|
| `ooty.*` | iMahesh | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:360_Panorama_-_Aerial_view_of_Sunrise_from_Ithalar_village,_Ooty.jpg |
| `vlt.*` | M. Cabral/ESO | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) | https://commons.wikimedia.org/wiki/File:The_VLT_points_up_into_the_Milky_Way_(ESO_Paranal_360_Marcio_Cabral_Chile_10-CC).jpg |
| `moor.*` | Tim Rademacher | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:2016-05-26_122834_Wunstorfer_Moor.jpg |

## Earth

Globe imagery (`assets/earth/`) is NASA material in the public domain (NASA media usage guidelines; no endorsement implied), except the Sentinel-2 crops in `region/*.b.webp`, which are CC BY 4.0 and need the attribution given below. Everything was resampled, colour-graded and converted to WebP. Within a few degrees of the South Pole, where the imagery has no usable detail, the snow surface, the station and the skiway are drawn by the shader: the station is to scale, positions are approximate.

| Files | Source | Credit | URL |
|---|---|---|---|
| `day-{2k,4k,8k}.webp`, water mask in `relief-*.webp` | Blue Marble Next Generation, topography + bathymetry, August 2004 (21600×10800). Ocean depth contrast reduced, land shadows lifted; the water mask is derived from its colour | NASA Earth Observatory / Reto Stöckli | https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x21600x10800.jpg |
| `clouds-{2k,4k,8k}.webp` | Blue Marble cloud composite (8192×4096). Polar ice suppressed | NASA Goddard Space Flight Center / Reto Stöckli | https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57747/cloud_combined_8192.tif (fetched through the Internet Archive copy) |
| `night-{3k,4k,8k}.webp` | Black Marble / Earth at Night 2012, Suomi NPP VIIRS (13500×6750). Painted blue base removed, lights only | NASA Earth Observatory / NOAA NGDC | https://eoimages.gsfc.nasa.gov/images/imagerecords/79000/79765/dnb_land_ocean_ice.2012.13500x6750.jpg (fetched through the Internet Archive copy) |
| Slopes in `relief-{1k,2k,4k}.webp` | GEBCO_08 elevation, NASA Earth Observatory rendering (21600×10800) | NASA Earth Observatory / GEBCO, British Oceanographic Data Centre | https://eoimages.gsfc.nasa.gov/images/imagerecords/73000/73934/gebco_08_rev_elev_21600x10800.png (fetched through the Internet Archive copy) |
| `milkyway-4k.webp`, `stars.bin` | Deep Star Maps 2020; the 3200 brightest star positions, colours and fluxes were extracted from the star map | NASA/Goddard Space Flight Center Scientific Visualization Studio; Gaia DR2: ESA/Gaia/DPAC | https://svs.gsfc.nasa.gov/4851 |
| `region/*.a.webp` | Blue Marble Next Generation, topography + bathymetry, August 2004, 500 m tiles, cropped around each destination | NASA Earth Observatory / Reto Stöckli | https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/ (`world.topo.bathy.200408.3x21600x21600.[A-D][12].jpg`) |
| `region/*.b.webp` | Sentinel-2 cloudless 2016, cropped around each destination, tone-matched to Blue Marble (modified) | EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016), CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ | https://tiles.maps.eox.at/wms (layer `s2cloudless`) |
| Closest level of `region/heron-island.b.webp`, `region/lady-elliot-island.b.webp` | Harmonized Landsat Sentinel-2 (HLS) S30/L30 reflectance, median of the five clearest days April-October 2023 | NASA EOSDIS GIBS / LP DAAC | https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi |
| `moon-{s,l,tl}.webp`, `moon-{s,l,tl}-relief.webp` | CGI Moon Kit: LRO Camera wide-angle colour mosaic and LOLA laser altimetry, near side and a crop around Taurus-Littrow; slopes derived from the elevation. The Moon is drawn 1.5 times its real apparent size | NASA's Scientific Visualization Studio (Ernie Wright); LROC / Arizona State University, LOLA / NASA Goddard | https://svs.gsfc.nasa.gov/4720 |

Air-mass approximation in the atmosphere shader: Christian Schüler, "An Approximation to the Chapman Grazing-Incidence Function for Atmospheric Scattering", GPU Pro 3.

## Panoramas

Sources: Wikimedia Commons, Poly Haven, NOIRLab and NASA, as listed per file. Changes made to every file: resized to
8192×4096, 4096×2048 and 1024×512, re-encoded to WebP, and re-projected into a 640×400 thumbnail. The adapted versions
of CC BY-SA images in `assets/pano/` and `assets/thumb/` stay under the license listed for them.

Further changes to individual panoramas:

- `taurus-littrow`: stitched by us from the individual Apollo 17 Station 6 photographs. The frames do not cover the
  whole sphere: about a third of it, everything below the frames including the ground at your feet, is reconstructed
  lunar soil, not photograph. The sky was painted black (removing lens flare), the colour cast neutralised except on the
  rover and the suit, and a height mismatch where the pan closes was spread over a bare slope. The réseau crosses are
  original.
- `machapuchare`: the photographer's legs, stick, shadow and blurred fingers were replaced with turf cloned from nearby.
- `grenzgletscher`, `rhone-fog`, `santorini-imerovigli`: the originals have a stretched sky overhead, because the drone
  could not photograph it. That part was replaced with a soft blur of the surrounding sky (above 24°, 50° and 34°
  elevation, fading in).
- `poetto-cagliari`: colour saturation reduced by 22 %.

| Files (`assets/pano/<id>.*`, `assets/thumb/<id>.webp`) | Title | Author | License | Source |
|---|---|---|---|---|
| `taurus-littrow` | Apollo 17 Station 6 pan, frames AS17-140-21484 to 21509 (21500 not available) | NASA / Eugene Cernan | [Public domain](https://www.nasa.gov/nasa-brand-center/images-and-media/) | https://apollojournals.org/alsj/a17/a17.sta6.html |
| `south-pole` | South Pole Telescope | NOIRLab/NSF/AURA | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | https://noirlab.edu/public/images/Pano3-2017Aug14-South-Pole-360-DrMichalik-CC3/ |
| `machapuchare` | Mardi Himal (Fishtail Mountain) 43 | Acharya Bipin | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Mardi_Himal_(Fishtail_Mountain)_43.jpg |
| `lofoten-hamnoy` | Lofoten -1 Hamnøy, Lofoten, Norway 2024-08-22 Henrique Pinto (Flickr public domain) | Henrique Pinto | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Lofoten_-1_Hamn%C3%B8y,_Lofoten,_Norway_2024-08-22_Henrique_Pinto_(Flickr_public_domain).jpg |
| `zumsteinspitze` | Zumsteinspitze Spherical Panorama | Capricorn4049 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Zumsteinspitze_Spherical_Panorama.jpg |
| `grenzgletscher` | Grenzgletscher 360 Grad | Daniel Reust | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Grenzgletscher_360_Grad.jpg |
| `fiamma-bregaglia` | Next to Fiamma, Spherical Panorama | Capricorn4049 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Next_to_Fiamma,_Spherical_Panorama.jpg |
| `otemma-glacier` | L'Aiguilette Spherical Panorama | Capricorn4049 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:L%27Aiguilette_Spherical_Panorama.jpg |
| `rhone-fog` | 360 Hochnebel Sunrise 2026 | Daniel Reust | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:360_Hochnebel_Sunrise_2026.jpg |
| `obersee-glarus` | Frozen Obersee Glarus panosphere 20210225 | Daniel Kraft | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Frozen_Obersee_Glarus_panosphere_20210225.jpg |
| `abisko-rihtonjira` | Rihtonjira 360 Degree | Jojoo64 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Rihtonjira_360_Degree.jpg |
| `arashiyama` | Kyoto Katsura-gawa, Arashiyama 360-degree | AsPJT | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Kyoto_Katsura-gawa,_Arashiyama_360-degree.jpg |
| `shanghai-bund` | Shanghai bund – Panorama (Greg Zaal via Poly Haven) | Greg Zaal | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Shanghai_bund_%E2%80%93_Panorama_(Greg_Zaal_via_Poly_Haven).jpg |
| `hulun-lake` | 新巴尔虎右旗 呼伦湖成吉思汗拴马桩之日落全景 | Liuxingy | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%E6%96%B0%E5%B7%B4%E5%B0%94%E8%99%8E%E5%8F%B3%E6%97%97_%E5%91%BC%E4%BC%A6%E6%B9%96%E6%88%90%E5%90%89%E6%80%9D%E6%B1%97%E6%8B%B4%E9%A9%AC%E6%A1%A9%E4%B9%8B%E6%97%A5%E8%90%BD%E5%85%A8%E6%99%AF.jpg |
| `medeu-almaty` | Алматы, Медео, сферопанорама (2) | Nikolai Bulykin | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%D0%90%D0%BB%D0%BC%D0%B0%D1%82%D1%8B,_%D0%9C%D0%B5%D0%B4%D0%B5%D0%BE,_%D1%81%D1%84%D0%B5%D1%80%D0%BE%D0%BF%D0%B0%D0%BD%D0%BE%D1%80%D0%B0%D0%BC%D0%B0_(2).jpg |
| `skazka-canyon` | Иссык-Кульская область, каньон Сказка, сферопанорама | Nikolai Bulykin | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%D0%98%D1%81%D1%81%D1%8B%D0%BA-%D0%9A%D1%83%D0%BB%D1%8C%D1%81%D0%BA%D0%B0%D1%8F_%D0%BE%D0%B1%D0%BB%D0%B0%D1%81%D1%82%D1%8C,_%D0%BA%D0%B0%D0%BD%D1%8C%D0%BE%D0%BD_%D0%A1%D0%BA%D0%B0%D0%B7%D0%BA%D0%B0,_%D1%81%D1%84%D0%B5%D1%80%D0%BE%D0%BF%D0%B0%D0%BD%D0%BE%D1%80%D0%B0%D0%BC%D0%B0.jpg |
| `jeti-oguz` | Джети-Огуз, разбитое сердце, сферопанорама изнутри | Nikolai Bulykin | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%D0%94%D0%B6%D0%B5%D1%82%D0%B8-%D0%9E%D0%B3%D1%83%D0%B7,_%D1%80%D0%B0%D0%B7%D0%B1%D0%B8%D1%82%D0%BE%D0%B5_%D1%81%D0%B5%D1%80%D0%B4%D1%86%D0%B5,_%D1%81%D1%84%D0%B5%D1%80%D0%BE%D0%BF%D0%B0%D0%BD%D0%BE%D1%80%D0%B0%D0%BC%D0%B0_%D0%B8%D0%B7%D0%BD%D1%83%D1%82%D1%80%D0%B8.jpg |
| `venice-molo` | Venice sunrise – Panorama (Greg Zaal and Rico Cilliers via Poly Haven) | Greg Zaal (Panorama) Rico Cilliers (Backplates) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Venice_sunrise_%E2%80%93_Panorama_(Greg_Zaal_and_Rico_Cilliers_via_Poly_Haven).jpg |
| `paris-bir-hakeim` | Pont de Bir-Hakeim and the Eiffel Tower, April 2007 | Alexandre Duret-Lutz | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0) | https://commons.wikimedia.org/wiki/File:Pont_de_Bir-Hakeim_and_the_Eiffel_Tower,_April_2007.jpg |
| `laon-cathedral` | Laon Cathedral Interior 360x180, Picardy, France - Diliff | Diliff | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Laon_Cathedral_Interior_360x180,_Picardy,_France_-_Diliff.jpg |
| `loch-lomond` | Loch Lomond panosphere 20211022 | Daniel Kraft | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Loch_Lomond_panosphere_20211022.jpg |
| `santorini-imerovigli` | Imerovigli view from drone - Santorini | Anna.Tsolidou | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Imerovigli_view_from_drone_-_Santorini.jpg |
| `paros` | Paros New Golden Beach South Panosphere 20250830 | Domob | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Paros_New_Golden_Beach_South_Panosphere_20250830.jpg |
| `poetto-cagliari` | Cagliari, Italy | Bella MIao | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Cagliari,_Italy.jpg |
| `goegap-night` | Rogland clear night – Panorama (Greg Zaal via Poly Haven) | Greg Zaal | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Rogland_clear_night_%E2%80%93_Panorama_(Greg_Zaal_via_Poly_Haven).jpg |
| `misty-pines` | Misty Pines | Greg Zaal (Poly Haven) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://polyhaven.com/a/misty_pines |
| `drakensberg-forest` | Mossy Forest | Greg Zaal (Poly Haven) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://polyhaven.com/a/mossy_forest |
| `table-mountain` | Table mountain 1 – Panorama (Greg Zaal and Rico Cilliers via Poly Haven) | Greg Zaal (Panorama) Rico Cilliers (Backplates) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Table_mountain_1_%E2%80%93_Panorama_(Greg_Zaal_and_Rico_Cilliers_via_Poly_Haven).jpg |
| `cape-of-good-hope` | White cliff top – Panorama (Greg Zaal and Rico Cilliers via Poly Haven) | Greg Zaal (Panorama) Rico Cilliers (Backplates) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:White_cliff_top_%E2%80%93_Panorama_(Greg_Zaal_and_Rico_Cilliers_via_Poly_Haven).jpg |
| `maunakea` | Gemini North Sunset 360 Panorama | International Gemini Observatory/NOIRLab/NSF/AURA/P. Horálek | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | https://noirlab.edu/public/images/2022_04_01_Gemini_North_360_Sunset2-CC/ |
| `barranca-huentitan` | Panorama esférico de la Barranca de Huentitán | ProtoplasmaKid | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Panorama_esf%C3%A9rico_de_la_Barranca_de_Huentit%C3%A1n.jpg |
| `volcan-yates` | Volcan Yates in 360 view | Hour.poing | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Volcan_Yates_in_360_view.jpg |
| `heron-island` | Heron Bommie SVII | © Underwater Earth / XL Catlin Seaview Survey / Christophe Bailhache | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Heron_Bommie_SVII.jpg |
| `lady-elliot-island` | Lady Elliot Island SVII | © Underwater Earth / XL Catlin Seaview Survey / Aaron Spence | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Lady_Elliot_Island_SVII.jpg |

## Sound

Field recordings, shortened, filtered, levelled and made to loop for this site. The adapted versions of CC BY-SA recordings (the files named in their rows) are offered under the same licence.
Which recording plays where, and what is from the place itself, is in `data/sound.json`.

| File in `assets/audio/` | Recording | Author | License | Source |
|---|---|---|---|---|
| `wind-ridge` | Tromsdalstinden / Sálašoaivi in North Norway / Sápmi - Soft mountain winds | anguscarlyle | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_65130_75224 |
| `wind-pines` | 5MXX+JW Valdivia, Chili - LCQA_AMB_VALDIVIA_FOREST PIN_WIND_AIRY_BIRDS_MS MKH MATRICED | henry.yohann | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_58043_66544 |
| `wind-grass` | Newborough / Niwbwrch, UK - Wind in the marram at Newborough / Niwbwrch | nathan | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | https://archive.org/details/aporee_36256_41588 |
| `wind-desert` | Cafe Tissardmine, Tissardmine, Marokko - Desert Wind | andrea | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_44293_50371 |
| `bund` | Wai Tan,Huangpu District - walk | Wu, Tsan-Cheng | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_20599_23926 |
| `seine` | Quai Voltaire, Paris, France - (384) Waves of the Seine | Piotrek Zyla | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_52829_60350 |
| `lagoon` | San Marco, 30100 Wenecja, Włochy - Gondolas bobbing on the waves | Suavas Lewy | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | https://archive.org/details/aporee_34352_39491 |
| `cove` | Επαρ.Οδ. Τήνου-Καλλονής 10, Τήνος 842 00, Ελλάδα - The Sound of Waves at seaside of Stavros | liana_ea | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_41074_46871 |
| `ocean-far` | 7HJV+XG Valdivia, Chili - LCQA_AMB_PUNTA CURIÑANCO_MIRADOR_LARGE_OCEAN ROAR_BIG WAVES_ROCKS_BIRDS_MS MKH MATRICED | henry.yohann | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_58047_66548 |
| `reef` | Kalk Bay Harbour, South Africa - Snapping Shrimps | Neville Smithers | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_38523_44034 |
| `reef` | Pestana Grand, Funchal, Portugal - underwater - crustaceans | alfa00 | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_64069_73885 |
| `cathedral` | Cathédrale Notre-Dame de Reims, Frankrijk - Cathédrale Notre-Dame de Reims | thefieldrec | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_30282_34852 |
| `surf-rocks` | 5HJW+QW Valdivia, Chili - AMB_LANCOYEN_OCEAN_WAVES_ROCKS_CLOSE_2_MS MKH MATRICED | henry.yohann | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_58002_66467 |
| `surf-beach` | Viale Amerigo Vespucci, 56, 54033 Carrara MS, Italia - Midnight ocean waves | isyizhou | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_63151_72659 |
| `pebbles` | Agiofaraggo Canyon Footpath, Festos 704 00, Greece - Waves on pebbles in Agiofarago | Molfetas | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | https://archive.org/details/aporee_37804_43263 |
| `lake-lap` | Lac Butgenbach, Belgique - Small waves on the lake | Flavien Gillié | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_55366_63266 |
| `waterfall` | Gufufoss, Seyðisfjörður, Island - Gufufoss | yankrticka | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_58662_67311 |
| `stream` | 5CCJ+2G Hollersbach im Pinzgau, Austria - Alpine Stream 1 | htuggle | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_65016_75099 |
| `leaves` | Atlantic Aeneas, Ajia Napa 5330, Cypr - 1132 windy weather | Piotrek Zyla | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_64336_74242 |
| `traffic-far`, `bund-clock` | the Bund,Shanghai - environmental sounds | Wu, Tsan-Cheng | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_20822_24168 |
| `mooring` | Marina Deportiva del Puerto de Alicante, Alicante, Spain - (21 BI) Boats creaking and crackling + RF interferences | Piotrek Zyla | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_53018_60587 |
| `bell-otagi` | Arrondissement d'Ukyō, Préfecture de Kyoto, Japon - Otagi Temple 3 bells for peace | Flavien Gillié | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_70093_81640 |
| `ship-horn` | Valparaíso, Valparaiso Region, Chile - Valparaíso, Harbour from the Hill, Cerro Baron | Lefteris Krysalis | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | https://archive.org/details/aporee_72001_84085 |
| `thunder` | Truenos y lluvia (sonido) 12.wav | Luis Alvaz | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | https://commons.wikimedia.org/wiki/File:Truenos_y_lluvia_(sonido)_12.wav |
| `icefall` | 7XC8+6M Seyðisfjörður, Island - Falling ice | yankrticka | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_58692_67344 |
| `lake-ice` | Chuncheon Lake Ice Formation , Gangwon-do, South Korea - Chuncheon Lake Ice Formation | abyssence | [Public domain (PDM 1.0)](https://creativecommons.org/publicdomain/mark/1.0/) | https://archive.org/details/aporee_31033_35675 |
| `robin` | Erithacus rubecula (European Robin), Tulipan Crescent, Callander, Scotland, GB | Kent P. McFarland | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | https://www.inaturalist.org/observations/398075159 |
| `neddicky` | Cisticola fulvicapilla silberbauer (Fynbos Neddicky), Karbonkelberg Hout Bay, Duiker Ridge | Chris Vynbos | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | https://www.inaturalist.org/observations/23585874 |
| `barking-gecko` | Ptenopus garrulus (Common Barking Gecko), Sesriem, Namibia | Eric Knight | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | https://www.inaturalist.org/observations/138111726 |
| `wind-snow` | 20221229 - Abisko Turiststation at night - Wind and snow.wav | Fabricio Cardenas | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | https://commons.wikimedia.org/wiki/File:20221229_-_Abisko_Turiststation_at_night_-_Wind_and_snow.wav |
| `drip` | Lithuania, Utena, ending rain | alas23/sala | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | https://archive.org/details/aporee_11780_13838 |
| `gull` | Larus fuscus (Lesser Black-backed Gull), 5006 Bergen, Norway | Jeremy Barker | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | https://www.inaturalist.org/observations/307066042 |
| `train-valley` | Passing train approching the valley, near Děčín, Czech Republic - landscape_shaping_sound | Robert Rehnig | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | https://archive.org/details/aporee_13907_16224 |

## Fonts (shell)

| Font | Author | License | Source |
|---|---|---|---|
| Noto Serif SC (Source Han Serif), subset | Adobe, Google | SIL OFL 1.1 (`assets/fonts/OFL-NotoSerifSC.txt`) | https://github.com/google/fonts/tree/main/ofl/notoserifsc |
| Ysabeau Office, subset; the wordmark is drawn from its outlines | Christian Thalmann | SIL OFL 1.1 (`assets/fonts/OFL-Ysabeau.txt`) | https://github.com/google/fonts/tree/main/ofl/ysabeauoffice |
