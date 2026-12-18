---
name: Emulator & Web Video / Hero Frame Capture (iOS, Android, Web)
description: Fast, zero-friction playbook for capturing live 30–60 FPS gameplay videos and hero frames across Web, iOS Simulator, and Android Emulator for Expo / R3F games.
---

# Emulator & Web Capture Playbook (Hard-Won Learnings)

## 0. Golden Rule: Stay Strictly Inside Workspace / Artifact Scratch
- **NEVER write or read `/tmp` or `/private/tmp`.** Reading/writing `/private/tmp` triggers manual user approval prompts on macOS.
- Put all capture artifacts directly in `<workspace>/simtests/` (for durable outputs) or `<appDataDir>/brain/<conversation-id>/scratch/` (for temporary intermediates).

---

## 1. Web (30 FPS Retina MP4 + Hero Frame) — Fastest (~20s)
- **Do NOT stitch browser screenshots** for gameplay videos (yields ~0.8 FPS choppy slideshows).
- **Do NOT try `page.evaluate` / `MediaRecorder` injection from `webview_browser`** — its scripts run in an isolated Web Worker without `window`/`document`.
- **What actually works (buttery 30 FPS, 0 dropped frames):**
  1. Keep a tiny Web-only `?record=<sec>` hook inside `Game.tsx`'s `onCreated={({ gl }) => ...}` that calls `gl.domElement.captureStream(30)` + `MediaRecorder` (`5 Mbps`, VP9/VP8) after a 2s warmup and `POST`s the `.webm` blob to a local Node receiver on `127.0.0.1:9998`, writing directly into `<workspace>/simtests/` (or `scratch/`).
  2. Support direct deep-link query params (`?autostart=1&zone=...`, `?report=1&segment=3`, `?bird=1`) so zero manual clicking is required.
  3. Transcode `.webm` → H.264 `yuv420p` `+faststart` `.mp4` via `/opt/homebrew/bin/ffmpeg` and extract hero frame with `-ss 5 -frames:v 1`.

---

## 2. Android Emulator (Native `adb` `screenrecord` + `screencap`) — ~25s Total
### Pitfalls That Waste Time
1. **NEVER run `adb shell uiautomator dump` on a live 60 FPS WebGL/R3F game.** `uiautomator` waits indefinitely for the UI thread to go "idle" and hangs for 2+ minutes before timing out!
2. **Expo Go first-launch onboarding sheet:** The first time Expo Go opens a project, it shows a bottom sheet (`Continue` button). Pressing `keyevent 4` (Back) exits Expo Go to the Home screen; tapping `Continue` opens the Dev Menu (whose `✕` button must then be tapped).
3. **Landscape vs. Portrait tap coordinates:** Physical resolution (`wm size`, e.g., `1344×2992` on Pixel 9 Pro XL) rotates to `2992×1344` in landscape (`user_rotation 1`). Always verify orientation from a 1s `screencap` before tapping buttons.
4. **Snapshot GL Context Loss + `screenrecord` Resolution Limit:** Resuming an emulator snapshot while an `expo-gl` app is open can drop GPU terrain/water buffers — always `adb shell am force-stop host.exp.exponent` and relaunch cleanly before recording. Also pass `--size 1280x720` to `adb shell screenrecord` on high-DPI AVDs (`2992×1344` Pixel 9 Pro XL exceeds the AVC hardware encoder limit and triggers a retry warning).

### Fast Recipe
```bash
ADB=~/Library/Android/sdk/platform-tools/adb
# 1. Port-forward Metro (no Wi-Fi/IP flakiness)
$ADB reverse tcp:8083 tcp:8083
# 2. Reuse cached Expo Go APK (~/.expo/android-apk-cache/Expo-Go-54.0.7.apk) if not installed
$ADB shell pm list packages | grep -q host.exp.exponent || $ADB install -r ~/.expo/android-apk-cache/Expo-Go-54.0.7.apk
# 3. Launch directly into Metro
$ADB shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8083
# 4. Record native 12s MP4 + mid-flight hero PNG directly into workspace simtests/
$ADB shell screenrecord --time-limit 12 --bit-rate 8000000 /sdcard/capture.mp4 &
RPID=$!
sleep 5
$ADB exec-out screencap -p > ./simtests/android_hero_frame.png
wait $RPID
$ADB pull /sdcard/capture.mp4 ./simtests/android_bird_mode.mp4
```

---

## 3. iOS Simulator (`xcrun simctl`) — ~20s Total
### Pitfalls That Waste Time
1. **iOS 18 `"Open in Expo Go?"` System Alert:** Calling `xcrun simctl openurl <UDID> exp://127.0.0.1:8083` pops a native confirmation dialog (`Cancel / Open`) that **cannot** be dismissed by `osascript` (macOS blocks System Events keystrokes without Accessibility permissions) or `simctl`.
2. **Prefer one of two clean zero-modal paths:**
   - **Native Simulator `.app` build (best for true native Metal/Expo-GL):** Build once via `npx expo run:ios` (or EAS `--profile development` simulator build) and launch directly via `xcrun simctl launch <UDID> com.beaversdamit.app` — zero Expo Go modal!
   - **Mobile Safari WebGL on iOS Simulator (zero-build instant capture):** `xcrun simctl openurl <UDID> "http://localhost:8083/?bird=1"` opens directly into Mobile Safari with zero confirmation dialogs and supports all deep-link query params (`?bird=1`, `?report=1`, `?zone=estuary`).
3. **Allow ~10s for first Safari load** of the Metro dev bundle before recording (check screenshot once to confirm the blue progress bar finished).

### Fast Recipe
```bash
UDID=$(xcrun simctl list devices booted | grep -Eo '[0-9A-F-]{36}' | head -n 1)
xcrun simctl openurl "$UDID" "http://localhost:8083/?bird=1"
sleep 10
xcrun simctl io "$UDID" recordVideo --codec=h264 --force ./simtests/ios_bird_mode.mp4 &
PID=$!
sleep 5
xcrun simctl io "$UDID" screenshot ./simtests/ios_hero_frame.png
sleep 7
kill -INT $PID
wait $PID
```

---

## 4. Recommended Future Improvement (Zero-Click Native Deep Links)
- Wire `expo-linking` (`Linking.useURL()` / `Linking.getInitialURL()`) in `Game.tsx` to read `?bird=1`, `?report=1`, `?zone=estuary`, and `?autostart=1` on **native iOS & Android** just like Web! Then `adb shell am start -d "exp://127.0.0.1:8083/--/?bird=1"` or `xcrun simctl openurl <UDID> "beavertown://?bird=1"` drops straight into any scene on native with **zero UI tapping**.
