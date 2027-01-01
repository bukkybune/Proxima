# Contract: the home screen widget

It builds on [contract.md](contract.md), [moods-and-pictures.md](moods-and-pictures.md), [home-extras.md](home-extras.md) and [nudges.md](nudges.md). Types: `src/types/widget.ts`. The drawing: `src/data/widget-art.ts`. If something here is wrong or missing, raise it with the architect.

**Android only.** An iPhone widget needs other code and a paid Apple account, so it is left out for now.

**Not here:** the board's words under the hearts, the countdown, notes, nudges, a tap that changes a mood, motion, a silent message that refreshes it.

## 1. What it shows

The two hearts, the dashed line, the moods and the tiny distance, as on `WidgetFun`. **Small:** one row of the home screen, four places wide. It can be made smaller or larger, but the drawing never gets larger than the board's (hearts 106 wide).

| | Your heart | Their heart | Distance |
| --- | --- | --- | --- |
| Paired | picture and mood | picture and mood | if there is one |
| No picture, or it is not here yet | pink | pink | |
| Signed in, not paired | picture and mood | dashed | |
| Guest, or signed out | pink | pink | |

- No words for any of these, no error, no "loading".
- **No background,** as on the board: it sits on the wallpaper. So the line and the distance have a thin white edge, which reads on light and dark. Nothing changes in dark mode.
- Everything scales together. Large text in the phone's settings does not change it; making the widget larger does.
- The distance is drawn from Patrick Hand's own shapes, so it needs no font. New letters in `distanceWords` need new shapes.
- **A tap anywhere opens the app** where it was, or Home after a fresh start. Not always Home, because that could throw away a half-written note. Their heart has no tap of its own.
- Screen reader: "You and Tolu. You are 14 miles apart". Without a pair: "Proxima".

## 2. The library: `react-native-android-widget` 0.26.1

| | `expo-widgets` 58 | `react-native-android-widget` |
| --- | --- | --- |
| Heart-shaped picture | no, only boxes with round corners | yes, from an SVG |
| Dashed line, turned hearts, handwriting | no | yes |
| Refresh while the app is closed | its plugin sets the period to 0 | starts our own code every so often |
| Picture in the widget list, button to add it | no | yes |

The whole widget is **one SVG**, which Android turns into one picture. So what we see here is very close to what the phone draws. The version is pinned, without `^`.

## 3. How fresh it is

**No migration, no new secrets, nothing new in the database.**

| | How late | |
| --- | --- | --- |
| While the app is open | at once, or up to 15 seconds for the other person's changes | yes |
| Android wakes it once an hour | **an hour or so, more at night or when the phone saves battery** | yes |
| A silent message when something changes | minutes, sometimes much later | not now |

- The hour is `updatePeriodMillis`. Each time our code runs for a few seconds: one status call, and a picture only if it is new. Half an hour is the shortest Android allows, and wakes the phone twice as often.
- **Samsung can put an app that is not opened for days to sleep.** Then it waits until the app is opened.
- The silent message needs another migration, another package and notifications turned on, and Android may hold it back just as long. Worth it only if an hour feels slow.

## 4. Privacy

Anyone who sees the phone sees the widget. It shows nothing that is not on Home.

| | When it is gone from the widget |
| --- | --- |
| Sign out | **at the tap, before anything is sent,** so also without internet |
| Signed out by the server, or another person signs in | as soon as the app or the hourly run knows |
| You unpair | with the answer |
| The other person unpairs, or deletes a picture | up to 15 seconds with the app open, otherwise with the next hourly run |
| No internet | it stays as it was, signed in |

- **That last hour cannot be avoided** without a message to the phone. The same is true of pictures already in the app.
- A removed picture is a pink heart until the next one is here. Never keep the old one.
- **Nothing of its own is kept:** pictures come from `pictures/{user id}/`, and what it shows is in `widget.json` in the same folder. So `deleteAllPictures`, `keepOnlyPicturesOf` and `keepOnlyPictures` clear it with the rest. The small copy for the drawing is deleted right after.
- Android keeps the finished drawing in the app's private folder. Drawing again deletes the one before, and removing the widget deletes it too. **So clearing always means drawing the empty hearts,** never only deleting files.
- Other apps can only read that drawing with its random name of 64 characters, which only the home screen app gets. Never log it.

## 5. App

**`src/lib/widget.tsx`,** the only file that knows the library:
- `isWidgetAvailable()`: Android, not `isRunningInExpoGo()`, and `TurboModuleRegistry.get('AndroidWidget')` is there. Otherwise load nothing and do nothing, without a warning.
- `drawWidget(state)` and `clearWidget()`. One at a time, the newest wins, and **nothing started before a `clearWidget()` may draw after it.** Without a widget on the home screen they only keep or delete `widget.json`.
- Root: `FlexWidget`, `match_parent` both ways, centered, `clickAction: 'OPEN_APP'`, the `accessibilityLabel`. In it one `SvgWidget` with `widgetSvg(...)`, its size `WIDGET_ART` times `min(1, width / 378, height / 130)`.
- Pictures: `findPicture`, then `expo-image-manipulator` to 320 on the shorter side, JPEG 0.8, `base64: true`. Delete its file.

**`index.js`** next to `app.json`, and `"main": "index.js"`: first `import 'expo-router/entry'`, then the task handler from `registerWidgetTaskHandler`, only where the widget is available. It has to be there at once, not after an `await`.

**The handler.** No screen is open, so no provider and no store exists.
1. `WIDGET_DELETED`, `WIDGET_CLICK`: nothing. `WIDGET_RESIZED`: draw what is in `widget.json`.
2. `WIDGET_ADDED`, `WIDGET_UPDATE`: draw `widget.json` first, or the empty hearts. Then read the session. None: `deleteAllPictures()` and the empty hearts. Could not be renewed right now: leave it.
3. `getMyStatus()`. `not_signed_in` counts as no session. Any other failure: leave it.
4. Another `paired_at` than in `widget.json`: `keepOnlyPictures(userId, [the two])`.
5. Pictures that are not here: `signPicture` and `downloadPicture`, as in the app, so with its checks.
6. Before drawing, the same person must still be signed in.

Android stops it after 30 seconds. Give up at 20 and draw what is there. It never asks for anything, never marks anything as seen, and sends no place or time zone.

**In the app:** draw when the two pictures, the moods, the pair or the distance changed, not with every status. Signed out at launch: `clearWidget()`. In `signOut`, call it **first**, before `beforeLeaving`.

**Settings:** the button "Add the widget", after "Countdown", only where it is available and none is on the home screen yet (`getWidgetInfo`). It calls `requestPinWidget`, and Android asks. If that gives `false`: "Hold an empty spot on your home screen, tap Widgets, then Proxima." Nothing about it anywhere else.

## 6. The build

- One new build. `npm run check-build` stays as it is.
- **The fingerprint changes.** From then on updates only reach phones with the new build. Both of you have to install it, over the old one. Nobody is signed out by that.
- **Expo Go** opens the app as before, without the widget.

**What is proved here:** the drawing, in a browser, in every state, on light, dark and mixed wallpaper and at the small size. That AndroidSVG 1.4 can do each thing used, by reading its source. The app config: receiver, sizes, hourly run and preview come out right. That the library's React Native classes all exist in 0.88.2, and that the app bundles with it.

**What only a build shows:** that the library compiles and survives the shrinking of a release build. **What only the phone shows:** the real size on a Samsung home screen, emoji height, the hourly run, the button that adds it. On some home screens the very first tap only corrects the size.

**An Android SDK here:** no. It and the Android libraries come from `dl.google.com` and Maven, which this machine may not reach, and npm and PyPI do not have them. Java and Gradle are here, so with those two hosts allowed a compile would be possible without using up a build.

**To spend as few builds as possible:** everything that can change later is JavaScript, drawing included, and goes out as an update. Only `app.json`, the packages and `assets/widget-preview.png` need a build. So try the size on the phone before changing them.

### For Bukky

1. Get the newest code, then `npm install` and `npx eas-cli@latest build --platform android --profile phone`.
2. Install it over the app you have. Send your friend the same link.
3. Open it, go to Settings and tap "Add the widget".

## 7. Who does what, and tests

| Owner | Files |
| --- | --- |
| Mobile | everything under `src/` except `src/types/` and `src/data/`, and `index.js` with the line `main` in `package.json` |
| Architect | `src/types/`, `src/data/`, `docs/`, `jest/`, `assets/widget-preview.png`, configs |
| Backend | nothing |

**Tests:** each row of the tables in sections 1 and 4. Expo Go and iPhone: nothing loaded, no button. Sign-out offline: the empty hearts are drawn before any request, and a run that was under way draws nothing after it. Another person signing in, in the app and between two runs. A new pair: no file of the former person left, `widget.json` included. A picture that is refused, missing, late or deleted. The handler without internet, with an ended session, over 20 seconds, and next to the open app. One drawing for several quick changes, none without a change. Small, wide and tall widgets. An emoji with several parts, and `<` or `&` where an emoji should be. `distanceWords` has no letter without a shape. The button: none yet, one there, `false`.
