# Tracker mobile

Phone app for the [tracker](../tracker) server. Every screen calls the server's `/api/tools/<name>`.

- **Today**: next 3 tasks, today's schedule, overdue, time tracked. Done / block / delete.
- **Add**: task, event, reminder or note with day, time, duration, reminder.
- **Track**: one-tap timers (commute, office, gym…) with GPS saved on the log.
- **Ask**: chat with the local AI agent.
- **Settings**: server URL.

Upcoming reminders are scheduled as phone notifications, so they fire even when the PC is off.

## 1. Server on the PC

```bash
cd ~/Desktop/tracker
TRACKER_HOST=0.0.0.0 uv run python app.py
```
Phone reaches it via Tailscale (`tailscale ip -4` on the PC → `http://100.x.y.z:8765` in Settings).

## 2. Build the APK

Cloud (needs a free Expo account):
```bash
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile apk
```
It prints a download link/QR for the `.apk`. Open it on the phone and install.

Local (needs JDK 17 + Android SDK, `ANDROID_HOME` set):
```bash
npx expo prebuild -p android
cd android && ./gradlew assembleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk
```

## Dev

```bash
npx tsc --noEmit && npx expo lint
```
