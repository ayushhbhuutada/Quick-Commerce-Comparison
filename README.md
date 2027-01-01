# SastaCart

An Android app that searches Zepto, Blinkit, Swiggy Instamart, Amazon Now and Flipkart Minutes at once,
shows the same product side by side with the cheapest highlighted, and opens that store's app to order.

## How it works

- Each store's own website opens inside the app, hidden behind the results, using your phone's connection, your
  sign-in and your delivery address. There is no server, and nothing is sent anywhere else.
- A search opens one search page per store. The app never refreshes prices on its own.
- To suit phones with 4 GB RAM, at most two store pages are open at once, without pictures, and each is closed once read.
- A price is shown only if the same figure is visible on the store's page.
- Products are compared only when the name and the pack size agree. Unsure matches are listed separately.
- Amazon and Flipkart listings with normal delivery are left out.
- Delivery and handling fees are not read. Enter them in the Basket to include them.

## Install and first use

1. Open the APK on your phone and allow installing from that source when Android asks.
2. Open each store once from the first screen and set the **same delivery address** in all five.
3. Search. If a store needs you (address, sign-in, "are you human" check), its button turns orange: tap it, do what it
   asks, then tap **Done**.
4. Work through [UAT.md](UAT.md) before relying on the prices.

If prices are wrong or missing, tap **Share report** under the results. Read it before sending: it contains your
search and a small piece of each store page.

## Limits

- No store except Swiggy offers a public price service, so the app reads the pages. A store can change its page or
  block this at any time, and its terms may not allow automated reading. Keep this for personal use.
- The app's name, "SastaCart", is a placeholder.

## Build and test

Needs Java 17 or newer, Gradle 8.9 or newer, and the Android SDK (`ANDROID_HOME`).

```bash
gradle assembleRelease
```

The APK is written to `app/build/outputs/apk/release/`. It is signed with the building computer's debug key, so an
APK built on a different computer installs only after removing the old one.

Tests need Node 22 and Playwright. Store pages in the tests are imitations with invented prices.

```bash
node --test "test/*.test.js"
```

| File | What it does |
| --- | --- |
| `app/src/main/assets/extract.js` | Reads products from a store page. Change this when a store changes its site. |
| `app/src/main/assets/hook.js` | Keeps a copy of the product data the page loads. |
| `app/src/main/assets/ui/match.js` | Pack sizes, product matching, basket totals. |
| `app/src/main/assets/ui/app.js` | Screens, and the search address of each store. |
| `app/src/main/java/…/MainActivity.java` | Store views, location permission, opening store apps. |
