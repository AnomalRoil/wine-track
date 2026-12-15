# Cave Man

Mobile-first wine-tasting tracker. Photograph a bottle, let Claude read the label, keep your notes and cellar on your device.

Live at [cave-man.wouaib.ch](https://cave-man.wouaib.ch/).

## Features

- Snap a bottle photo, and its back label if you like; the Claude API reads both in one request and extracts name, producer, vintage, grapes, appellation, site (climat, lieu-dit or named village, such as Plan de Dieu in Côtes du Rhône Villages, also shown in the name), designation (AOP, DOCG, AVA…), region, and color for you to confirm.
- The designation shows as a tag in the wine list and on the wine page, and the site under the wine's place.
- Up to six photos per wine, one of them the cover shown in lists. At six, the add buttons turn off; adding to a wine that already has photos, or restoring a backup, keeps its existing photos first and tells you how many new ones did not fit. Open any wine or tasting photo full screen to pinch, double-tap or drag to zoom and swipe between photos; crop and turn a photo at any time, as the original is kept.
- The text on each wine photo is transcribed as written, in the same request as the label reading, or in the background for photos added later. Read and correct it under the photo in the viewer; every lookup sends it along, so back-label facts such as alcohol, grapes, vineyard, parcel or bottling date guide the answers.
- Optional percentage per grape, with a warning when the blend doesn't total 100%; an optional online lookup finds the varieties and, when a source states them, their percentages, with a link to that source.
- Optional offline wine names database (LWIN, about 185,000 wines): name suggestions while typing, a proposed match after reading a label that also fills the site and designation, region, appellation, site and designation completion in CSV imports and details lookups (reviewed field by field), the site and designation of wines already linked to LWIN filled on download, and a hint when a new wine is already in the collection.
- Tasting notes with half-star ratings, place and who was there; filter the collection by vintage, grape, region or appellation, color, rating, or free text (accents and case ignored).
- Wines tasted elsewhere: when adding a wine, choose **Just tasted** to save it with a tasting and no bottle. It stays in the collection marked "Tasted only", with a filter chip, and buying it later turns it into a cellar wine.
- Optional detailed tasting sheet: what you ate, photos, appearance, nose with an aroma picker by family, palate and conclusion; summarized on the wine page and in the journal.
- Cellars: several named cellars, bottle sizes, additions with purchase price and place, removals (drunk, gifted, stock adjustment) and transfers between cellars.
- Cellar view: racks drawn as grids of bottle slots (lying, standing or shifted rows, optional back layer). Place, move and drink bottles, copy a bottle into several empty slots at once to add those bottles to the stock, highlight them with the search and filters, and photograph a new bottle straight into an empty slot. The list of wines to place in a slot shows each wine's producer and vintage, and its search matches the producer.
- Storage-conditions checklist per cellar (temperature, humidity, light, …) with a 0–100 score, advice for each weak point, and a hint to drink earlier when a wine sits in poor storage.
- Journal of every stock movement and tasting, searchable like the collection.
- Value tracking: average purchase price, current value per bottle with history, added value of the bottles in stock.
- Overview: bottle, wine and cellar totals, invested and estimated value, composition by type, country, region, appellation, grape, vintage, size and cellar, bottles added, drunk and gifted per month and year, cellar value over time, top gains, most drunk regions, rating distribution, and ready / at peak / in decline shortcuts.
- Optional "Hide prices" setting that masks every amount.
- Tags and a wishlist, usable as filters; sort by value or purchase price.
- Share a wine as a one-page PDF from its page: cover photo, latest tasting notes, appellation with its designation, site, origin, grapes, drinking window, serving advice, taste profile and rating, without prices, stock or tags. It opens the phone's share sheet, or downloads where sharing files is not supported.
- Drinking window per wine (ready, peak, decline) with a phase badge, a timeline, and a phase filter and "drink first" sort; serving temperature in °C or °F, decanting time and a taste profile, all fillable by an online lookup that prefers the producer's own window, then merchants' and critics', and links to its source; windows you edit show as set by you.
- Drink-before dates and "taste again in N years" reminders, with a due view that also lists wines in stock reaching peak or decline this year, and `.ics` calendar export.
- English, French and German UI.
- All data stays in the browser (IndexedDB). One-file JSON backup export/import.
- CSV import with a template (drinking-window years included), per-line validation (values not understood are left empty and listed before you import) and duplicate detection (matching wines get the bottles), optional batched completion of grapes and regions by Claude or the LWIN database, with each completed field highlighted to accept, reject or edit before importing; CSV export in the same columns. Grapes read and write as "Merlot 60%, Cabernet Franc 40%" or a plain list.
- Check my collection: free local checks for likely mistakes (odd or missing vintages, the producer in the name, a village in the appellation, duplicates, drinking windows, grape percentages…), then an optional Claude pass with a cost estimate first, which resumes where it left off when you reopen the app and proposes corrections you accept field by field.
- Printable insurance inventory per cellar with purchase prices, estimated values, totals and bottles without any price.
- Installable PWA, works offline. Apart from checking this site for new builds and the optional wine names download from this site, the only network calls are label extraction and wine lookups to `api.anthropic.com` with your own API key, entered in Settings and stored only on the device.

## Development

```sh
npm ci
npm run dev      # local dev server
npm run check    # svelte-check + tsc
npm test         # vitest: unit tests in node, *.svelte.test.ts component tests in jsdom
npm run build && npm run preview   # production build
npm run lwin     # downloads LWIN into public/lwin/; pass a local .xlsx path to skip the download
```

Merges to `main` deploy to GitHub Pages via Actions.

## Attribution

The wine names database is built from [LWIN](https://www.liv-ex.com/lwin/) © Liv-ex, licensed under [CC BY 4.0](https://liv-ex.com/lwin-creative-commons-licence/). It is modified: only live wine codes are kept, mixed cases and unused columns are dropped, and the data is reformatted.
