
## Panorama viewer

`src/pano.js` and `src/audio.js` use no third-party code or audio. The panoramas in `dev/sample/` are test
material for `dev/pano.html` only; each was resized and re-encoded to WebP.

| File | Author | License | Source |
|---|---|---|---|
| `ooty.*` | iMahesh | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:360_Panorama_-_Aerial_view_of_Sunrise_from_Ithalar_village,_Ooty.jpg |
| `vlt.*` | M. Cabral/ESO | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) | https://commons.wikimedia.org/wiki/File:The_VLT_points_up_into_the_Milky_Way_(ESO_Paranal_360_Marcio_Cabral_Chile_10-CC).jpg |
| `moor.*` | Tim Rademacher | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:2016-05-26_122834_Wunstorfer_Moor.jpg |

## Earth

All globe imagery (`assets/earth/`) is NASA material, in the public domain (NASA media usage guidelines; no endorsement implied). Everything was resampled, colour-graded and converted to WebP.

| Files | Source | Credit | URL |
|---|---|---|---|
| `day-{2k,4k,8k}.webp`, water mask in `relief-*.webp` | Blue Marble Next Generation, topography + bathymetry, August 2004 (21600×10800). Ocean depth contrast reduced, land shadows lifted; the water mask is derived from its colour | NASA Earth Observatory / Reto Stöckli | https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x21600x10800.jpg |
| `clouds-{2k,4k,8k}.webp` | Blue Marble cloud composite (8192×4096). Polar ice suppressed | NASA Goddard Space Flight Center / Reto Stöckli | https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57747/cloud_combined_8192.tif (fetched through the Internet Archive copy) |
| `night-{2k,4k,8k}.webp` | Black Marble / Earth at Night 2012, Suomi NPP VIIRS (13500×6750). Painted blue base removed, lights only | NASA Earth Observatory / NOAA NGDC | https://eoimages.gsfc.nasa.gov/images/imagerecords/79000/79765/dnb_land_ocean_ice.2012.13500x6750.jpg (fetched through the Internet Archive copy) |
| Slopes in `relief-{1k,2k,4k}.webp` | GEBCO_08 elevation, NASA Earth Observatory rendering (21600×10800) | NASA Earth Observatory / GEBCO, British Oceanographic Data Centre | https://eoimages.gsfc.nasa.gov/images/imagerecords/73000/73934/gebco_08_rev_elev_21600x10800.png (fetched through the Internet Archive copy) |
| `milkyway-4k.webp`, `stars.bin` | Deep Star Maps 2020; the 5200 brightest star positions, colours and fluxes were extracted from the star map | NASA/Goddard Space Flight Center Scientific Visualization Studio; Gaia DR2: ESA/Gaia/DPAC | https://svs.gsfc.nasa.gov/4851 |

Air-mass approximation in the atmosphere shader: Christian Schüler, "An Approximation to the Chapman Grazing-Incidence Function for Atmospheric Scattering", GPU Pro 3.

## Panoramas

All place panoramas come from Wikimedia Commons. Changes made to every file: resized to 8192×4096, 4096×2048 and
1024×512, re-encoded to WebP, and re-projected into a 640×400 thumbnail. `paranal` was also padded at the bottom with
a blurred gradient, because the original does not cover the ground directly below the camera. The adapted versions of
CC BY-SA images in `assets/pano/` and `assets/thumb/` stay under the license listed for them.

| Files (`assets/pano/<id>.*`, `assets/thumb/<id>.webp`) | Title | Author | License | Source |
|---|---|---|---|---|
| `shanghai-bund` | Shanghai bund – Panorama (Greg Zaal via Poly Haven) | Greg Zaal | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Shanghai_bund_%E2%80%93_Panorama_(Greg_Zaal_via_Poly_Haven).jpg |
| `yellow-crane-tower` | 武昌 黄鹤楼片区之全景 01 | Liuxingy | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%E6%AD%A6%E6%98%8C_%E9%BB%84%E9%B9%A4%E6%A5%BC%E7%89%87%E5%8C%BA%E4%B9%8B%E5%85%A8%E6%99%AF_01.jpg |
| `hulun-lake` | 新巴尔虎右旗 呼伦湖成吉思汗拴马桩之日落全景 | Liuxingy | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%E6%96%B0%E5%B7%B4%E5%B0%94%E8%99%8E%E5%8F%B3%E6%97%97_%E5%91%BC%E4%BC%A6%E6%B9%96%E6%88%90%E5%90%89%E6%80%9D%E6%B1%97%E6%8B%B4%E9%A9%AC%E6%A1%A9%E4%B9%8B%E6%97%A5%E8%90%BD%E5%85%A8%E6%99%AF.jpg |
| `xiequ-garden` | Xiequ yuan – Panorama (Greg Zaal via Poly Haven) | Greg Zaal | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Xiequ_yuan_%E2%80%93_Panorama_(Greg_Zaal_via_Poly_Haven).jpg |
| `mutianyu-watchtower` | Mutianyu – Panorama (Greg Zaal via Poly Haven) | Greg Zaal | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Mutianyu_%E2%80%93_Panorama_(Greg_Zaal_via_Poly_Haven).jpg |
| `arashiyama` | Kyoto Katsura-gawa, Arashiyama 360-degree | AsPJT | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Kyoto_Katsura-gawa,_Arashiyama_360-degree.jpg |
| `medeu-almaty` | Алматы, Медео, сферопанорама (2) | Nikolai Bulykin | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%D0%90%D0%BB%D0%BC%D0%B0%D1%82%D1%8B,_%D0%9C%D0%B5%D0%B4%D0%B5%D0%BE,_%D1%81%D1%84%D0%B5%D1%80%D0%BE%D0%BF%D0%B0%D0%BD%D0%BE%D1%80%D0%B0%D0%BC%D0%B0_(2).jpg |
| `skazka-canyon` | Иссык-Кульская область, каньон Сказка, сферопанорама | Nikolai Bulykin | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%D0%98%D1%81%D1%81%D1%8B%D0%BA-%D0%9A%D1%83%D0%BB%D1%8C%D1%81%D0%BA%D0%B0%D1%8F_%D0%BE%D0%B1%D0%BB%D0%B0%D1%81%D1%82%D1%8C,_%D0%BA%D0%B0%D0%BD%D1%8C%D0%BE%D0%BD_%D0%A1%D0%BA%D0%B0%D0%B7%D0%BA%D0%B0,_%D1%81%D1%84%D0%B5%D1%80%D0%BE%D0%BF%D0%B0%D0%BD%D0%BE%D1%80%D0%B0%D0%BC%D0%B0.jpg |
| `jeti-oguz` | Джети-Огуз, разбитое сердце, сферопанорама изнутри | Nikolai Bulykin | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:%D0%94%D0%B6%D0%B5%D1%82%D0%B8-%D0%9E%D0%B3%D1%83%D0%B7,_%D1%80%D0%B0%D0%B7%D0%B1%D0%B8%D1%82%D0%BE%D0%B5_%D1%81%D0%B5%D1%80%D0%B4%D1%86%D0%B5,_%D1%81%D1%84%D0%B5%D1%80%D0%BE%D0%BF%D0%B0%D0%BD%D0%BE%D1%80%D0%B0%D0%BC%D0%B0_%D0%B8%D0%B7%D0%BD%D1%83%D1%82%D1%80%D0%B8.jpg |
| `wadi-rum` | Night Panorama in Wadi Rum | Faraheed | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Night_Panorama_in_Wadi_Rum.jpg |
| `zumsteinspitze` | Zumsteinspitze Spherical Panorama | Capricorn4049 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Zumsteinspitze_Spherical_Panorama.jpg |
| `otemma-glacier` | L'Aiguilette Spherical Panorama | Capricorn4049 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:L%27Aiguilette_Spherical_Panorama.jpg |
| `fiamma-bregaglia` | Next to Fiamma, Spherical Panorama | Capricorn4049 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Next_to_Fiamma,_Spherical_Panorama.jpg |
| `obersee-glarus` | Frozen Obersee Glarus panosphere 20210225 | Daniel Kraft | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Frozen_Obersee_Glarus_panosphere_20210225.jpg |
| `venice-molo` | Venice sunrise – Panorama (Greg Zaal and Rico Cilliers via Poly Haven) | Greg Zaal (Panorama) Rico Cilliers (Backplates) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Venice_sunrise_%E2%80%93_Panorama_(Greg_Zaal_and_Rico_Cilliers_via_Poly_Haven).jpg |
| `paris-bir-hakeim` | Pont de Bir-Hakeim and the Eiffel Tower, April 2007 | Alexandre Duret-Lutz | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0) | https://commons.wikimedia.org/wiki/File:Pont_de_Bir-Hakeim_and_the_Eiffel_Tower,_April_2007.jpg |
| `loch-lomond` | Loch Lomond panosphere 20211022 | Daniel Kraft | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Loch_Lomond_panosphere_20211022.jpg |
| `abisko-rihtonjira` | Rihtonjira 360 Degree | Jojoo64 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Rihtonjira_360_Degree.jpg |
| `paros` | Paros New Golden Beach South Panosphere 20250830 | Domob | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Paros_New_Golden_Beach_South_Panosphere_20250830.jpg |
| `poetto-cagliari` | Cagliari, Italy | Bella MIao | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Cagliari,_Italy.jpg |
| `laon-cathedral` | Laon Cathedral Interior 360x180, Picardy, France - Diliff | Diliff | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Laon_Cathedral_Interior_360x180,_Picardy,_France_-_Diliff.jpg |
| `table-mountain` | Table mountain 1 – Panorama (Greg Zaal and Rico Cilliers via Poly Haven) | Greg Zaal (Panorama) Rico Cilliers (Backplates) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Table_mountain_1_%E2%80%93_Panorama_(Greg_Zaal_and_Rico_Cilliers_via_Poly_Haven).jpg |
| `goegap-night` | Rogland clear night – Panorama (Greg Zaal via Poly Haven) | Greg Zaal | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Rogland_clear_night_%E2%80%93_Panorama_(Greg_Zaal_via_Poly_Haven).jpg |
| `cape-of-good-hope` | White cliff top – Panorama (Greg Zaal and Rico Cilliers via Poly Haven) | Greg Zaal (Panorama) Rico Cilliers (Backplates) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:White_cliff_top_%E2%80%93_Panorama_(Greg_Zaal_and_Rico_Cilliers_via_Poly_Haven).jpg |
| `thomas-tucker-wreck` | Tucker wreck – Panorama (Greg Zaal and Rico Cilliers via Poly Haven) | Greg Zaal (Panorama) Rico Cilliers (Backplates) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Tucker_wreck_%E2%80%93_Panorama_(Greg_Zaal_and_Rico_Cilliers_via_Poly_Haven).jpg |
| `golden-gate-highlands` | Kiara 1 dawn 16k – Panorama (Greg Zaal via Poly Haven) | Greg Zaal | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Kiara_1_dawn_16k_%E2%80%93_Panorama_(Greg_Zaal_via_Poly_Haven).jpg |
| `sterkfontein-dam` | Qwantani sunset – Panorama (Greg Zaal and Jarod Guest via Poly Haven) Kopie | Greg Zaal (Panorama) Jarod Guest (Processing) | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | https://commons.wikimedia.org/wiki/File:Qwantani_sunset_%E2%80%93_Panorama_(Greg_Zaal_and_Jarod_Guest_via_Poly_Haven)_Kopie.jpg |
| `maunakea` | Gemini North Under a Blanket of Airglow 360 Panorama (iotw2509b) | International Gemini Observatory/NOIRLab/NSF/AURA/P. Horálek (Institute of Physics in Opava) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) | https://commons.wikimedia.org/wiki/File:Gemini_North_Under_a_Blanket_of_Airglow_360_Panorama_(iotw2509b).jpg |
| `awaawaloa` | Awawaloa view photosphere | Sdkb | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Awawaloa_view_photosphere.jpg |
| `barranca-huentitan` | Panorama esférico de la Barranca de Huentitán | ProtoplasmaKid | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Panorama_esf%C3%A9rico_de_la_Barranca_de_Huentit%C3%A1n.jpg |
| `kitt-peak` | All-Nighter on Kitt Peak (360 Panorama) (iotw2641b) | KPNO/NOIRLab/NSF/AURA/P. Horálek (Institute of Physics in Opava) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) | https://commons.wikimedia.org/wiki/File:All-Nighter_on_Kitt_Peak_(360_Panorama)_(iotw2641b).jpg |
| `rubin-observatory` | Rubin During First Look Observation Campaign (360-degree Panorama) (noirlab2521bf) | RubinObs/NOIRLab/SLAC/NSF/DOE/AURA/P. Horálek (Institute of Physics in Opava) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) | https://commons.wikimedia.org/wiki/File:Rubin_During_First_Look_Observation_Campaign_(360-degree_Panorama)_(noirlab2521bf).jpg |
| `paranal` | 360° panorama of the VLT platform at sunset (vlt-sunset360-cc-extended) | ESO/S. Brunier | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) | https://commons.wikimedia.org/wiki/File:360%C2%B0_panorama_of_the_VLT_platform_at_sunset_(vlt-sunset360-cc-extended).jpg |
| `volcan-yates` | Volcan Yates in 360 view | Hour.poing | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Volcan_Yates_in_360_view.jpg |
| `alcantara` | Largo do Carmo 360 | Túllio F | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | https://commons.wikimedia.org/wiki/File:Largo_do_Carmo_360.jpg |
| `heron-island` | Heron Bommie SVII | © Underwater Earth / XL Catlin Seaview Survey / Christophe Bailhache | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Heron_Bommie_SVII.jpg |
| `lady-elliot-island` | Lady Elliot Island SVII | © Underwater Earth / XL Catlin Seaview Survey / Aaron Spence | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | https://commons.wikimedia.org/wiki/File:Lady_Elliot_Island_SVII.jpg |
