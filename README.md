<img src="assets/icon.svg" width="64" height="64" alt="">

# walk

Created in [T3 Code](https://t3.codes).

## Character lab

![Theo and Menthy in the fitting pose, shown from the front and back](docs/characters.png)

`npm run dev:client`, then open **http://localhost:5173/lab.html** to look at Theo & Menthy on their own.
Query params: `view=front|back|side|three`, `pose=fit|idle|walk|run|fly|sit|cast|jump`, `zoom=0.5`,
`grid=hat|shirt|pants` (lineup of every garment), `theo=hat,shirt,pants&tc=#hex,#hex,#hex` (same for `menthy`/`mc`).

Use [the fitting pose](http://localhost:5173/lab.html?pose=fit&view=three) to compare the silhouettes. Add `&grid=shirt` for the wardrobe lineup or `&spin=1` to check the fit from all sides.
