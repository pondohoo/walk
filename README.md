<img src="assets/icon.svg" width="64" height="64" alt="">

# Walk — Tiny Japan Adventure

A cel-shaded, two-player 3D browser game set on a miniature spherical Japan planet starring **Theo** & **Menthy**, inspired by [Messenger](https://messenger.abeto.co).

## Features
- **Elemental Superpowers & Destruction** (`1–4` + Click / `E`, works on foot, on the train, and while flying):
  - **1 🔥 Solar Laser** — Volumetric laser beam that scorches fire zones, lights lanterns, burns monsters, and blasts crates, sake barrels, vending machines, bamboo, and street props into flying debris.
  - **2 🌊 Tidal Surge** — Pressurized hydro wave leaving shimmering water puddles, shoving enemies, and blooming sakura trees.
  - **3 ⚡ Thunder Strike** — Sky-to-ground lightning bolt that energizes neon signs, supercharges the coastal train, and stuns yokai.
  - **4 ❄️ Cryo Nova** — Ice spike burst that freezes monsters solid in ice blocks and creates walkable ice platforms over water.
  - **6 Elemental Reactions** (solo or co-op): Steam Detonation (`🔥+🌊`), Plasma Overload (`🔥+⚡`), Electro-Surge Chain (`🌊+⚡`), Deep Freeze (`🌊+❄️`), Thermal Shatter (`🔥+❄️`), and Superconduct Nova (`⚡+❄️`).
- **Full-Size Rideable Enoden Train**: 3-car coastal train circling the planet with 2 stations (*Yokocho-Mae* and *Sakura-Hama*). Press `R` nearby to hop aboard with your partner, fire powers out the open windows, or fly onto the roof to train-surf.
- **NPCs, Animals & Monsters**: 12 Japanese NPCs & animals (Chef Kenji, Miko Hana, Stationmaster Taro, Tea Master Mei, Yuzu Capybara, Shiba Inu, Calico Cat, Nara Deer, townsfolk) plus roaming Oni Brutes, Chochin-Obake Lantern Yokai, Yuki Slimes, and a giant **Mini-Kaiju** boss.
- **3 Replayable Mini-Games** (`M` or map start pillars): **Ring Flight Rush**, **Yokai Elemental Arena**, and **Destruction Derby**.
- **Explorer Log & Achievements** (`J`): 16 achievements, 10 collectible **Tourist Attraction Stamps** (sit with `G` on grounded benches, stools, shrines, onsen & Mt. Fuji summit), and 12 hidden **Map Treasures** (including rooftop, sky, crate-hidden & vending-machine secrets).
- **Online 2-Player Rooms & Wardrobe** (`O` / `Tab`): Shareable `?room=CODE` multiplayer rooms synced over WebSockets, full Hat / Shirt / Pants customization, and clickable Sky/Weather control (`T`).

## Run locally

```bash
npm install
npm run dev
```

- Game client: **http://localhost:5173/**
- Production build + single-port server (`dist/` + `/ws`):
  ```bash
  npm run build
  npm run start
  ```

## Character lab

`npm run dev:client`, then open **http://localhost:5173/lab.html** to inspect Theo & Menthy on their own.
Query params: `view=front|back|side|three`, `pose=idle|walk|run|fly|sit|cast|jump`, `zoom=0.5`,

`grid=hat|shirt|pants` (lineup of every garment), `theo=hat,shirt,pants&tc=#hex,#hex,#hex` (same for `menthy`/`mc`).

Use [the fitting pose](http://localhost:5173/lab.html?pose=fit&view=three) to compare the silhouettes. Add `&grid=shirt` for the wardrobe lineup or `&spin=1` to check the fit from all sides.
