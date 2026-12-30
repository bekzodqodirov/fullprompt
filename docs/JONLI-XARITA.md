# Jonli xarita — the customer's live 3D map and 3D cartons

His words, 2026-12-29/30: «client tomoni … hech kimda yoq», then «client cabineti hozir yaxshi malumotlar toliq … faqat
kerakli joylarda va realistik 3d kerak multikga ohwagan emas», «yaqinlashtirsa mashina yana yaqinlashtirsa mashinani
ichida yukigacha», «kartani znachokini kozga tashlanadgan qilib ber va katalashtirishga instruction ber», «mashina
ikonkasini … gsr furasi bolib korinsin», and the go-ahead «cabinet yoqdi shuni qoshsak boladi». BUILT, no migration.

## What the customer has

- **The card** at the top of «Yuklar» (`cabinet-map-card.tsx`): the region, their road, our lorry. It replaced «🗺 Xaritada».
- **The live map** (`cabinet-live-map.tsx` → `cabinet-3d/live-map.ts`): one zoom, four stops: whole road · truck · inside · one
  carton. The first opening explains the gesture («Ko‘rsatib ber» drives the zoom by itself); «?» shows it again.
- **3D cartons** (`cabinet-box-view.tsx`): a lot's carton in its real size and the lot on pallets.
- Everything else in the cabinet is as it was. The flat map (`cabinet-map.tsx`) stays whole.

## Rules a change must keep

1. **The flat map is the way out of every failure**: setting `cabinet_map_3d` off, no WebGL 2, ≤ 2 GB of memory, a lost graphics
   context, a failed download, or the person's own «Oddiy xaritaga o‘tish» (remembered on the phone).
2. **Nothing private in the picture.** No batch code, no plate, nobody else's client code; others' cargo is drawn without a word.
3. **Nothing invented is printed.** Centimetres only from `boxCmOf` (uniform lot, all three typed); kilometres only when the truck
   is near its road (`trackOf`: 8 km for a phone, 30 km for an estimate) and is not past its schedule, with «~» on an estimate; the place inside the trailer is
   said to be approximate, because the system does not record it.
4. **No outside host from the browser.** Pictures come from `/sat/v1/` (static, cached for good — change a file, change the folder)
   and `/api/cabinet/sat/<cell>` (signed). The service worker must not precache `public/sat` (`globPublicPatterns`).
5. **The close-up is drawn once and kept** (`satellite/service.ts`, storage `sat/v1/`): one at a time, only on our roads
   (`onCorridor`), 5-12 s the first time, then from storage. A refusal is 503 and the zoom stops above that place.
   `SAT_NETWORK=off` in both suites.
6. three.js is imported only by files under `cabinet-3d/`, and those only through `import()`: the cabinet's first load carries none of it.

## Where the data comes from

| What | Source | Where |
|---|---|---|
| Satellite pictures | ESA WorldCover 2021, Sentinel-2 composite (CC BY 4.0) | `/sat/v1/base`, `r<lon>_<lat>`; close-ups by `satellite/draw.ts` |
| Heights | AWS / Mapzen terrain tiles | the `.png` beside each picture: (metres + 200) × 7 in two channels |
| Roads, houses | OpenStreetMap through Overture (ODbL) | `/sat/v1/road/*`, `roads.json`, `houses/*` (Central Asia only: China's are too sparse) |
| Lorry | modelled for this map | `/sat/v1/truck.glb`, `fura*.webp` |

The credit line on the map is a condition of those licences. The scripts that made the files are with the project's files
(`mijoz-3d/kabinet-4/manba/repo`), not in the repo. A new pair of warehouses needs a road: `road-keys.ts`, its file, `roads.json`,
`ROAD_SKETCH` (`tests/unit/cabinet-3d.test.ts` holds the four together). Without one the truck is a pin and the zoom stops above it.

## Stated

- Not run inside Telegram or on a real phone here; the first openings after the deploy are the proof. `[satellite]` in the app's
  log says what was drawn and how long it took.
- The server must reach `esa-worldcover-s2.s3.eu-central-1.amazonaws.com` and `s3.amazonaws.com`.
- About 150 000 real houses along the Central Asian roads; in China the ground is empty of houses close up.
