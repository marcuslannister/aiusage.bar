# Metrix.Bar Host Verification Notes (macOS)

Reference for verifying `dist/aiusage.bar` in Metrix.Bar on macOS without reverse-engineering the app binary.

## Host Environment

- Verified host: Metrix.Bar `0.6.0` (build `1.1.51`) at `/Applications/Metrix.Bar.app`.
- App logs: `~/Library/Logs/Metrix.Bar/app.log` and `~/Library/Logs/Metrix.Bar/crash.log`.
- Unified log: `/usr/bin/log show --last 5m --predicate 'process == "Metrix.Bar"'`.
- Storage and installed bundle:
  - `~/Library/Application Support/Metrix.Bar/instances.json` (contains base64 `sourceCode` per instance)
  - `~/Library/Application Support/Metrix.Bar/Dashboards/<instance-id>.bar`
  - `~/Library/Application Support/Metrix.Bar/localStorage/<instance-id>.json`
  - `~/Library/Application Support/Metrix.Bar/` SQLite history database

## Updating an Installed Copy in Place

1. Quit Metrix.Bar before updating:
   - `osascript -e 'tell application "Metrix.Bar" to quit'` can fail with `-128 (User canceled)`.
   - Stop cleanly with `pkill -TERM -x Metrix.Bar` and wait until `pgrep -x Metrix.Bar` exits non-zero.
2. Run `scripts/update-in-place.sh dist/aiusage.bar`.
   - The script backs up `~/Library/Application Support/Metrix.Bar` to `~/Library/Application Support/Metrix.Bar.bak-<timestamp>` before updating `instances.json` and `Dashboards/<instance-id>.bar`.
   - On PR branches based on `upstream/main` where `scripts/` is absent, extract the script from `main` into an ignored scratch path (`git show main:scripts/update-in-place.sh`) instead of switching branches.
3. Relaunch with the full app bundle path:
   - Use `open -a /Applications/Metrix.Bar.app`.
   - `open -a Metrix.Bar` can fail with `Unable to find application named 'Metrix.Bar'`.

## Runtime Timing and Log Quirks

- **Startup delay**: Metrix.Bar `0.6.0` can spend ~60–70 seconds in `account operation=persist` / `account operation=refresh` after launch before the dashboard worker writes to `localStorage` or SQLite. Wait until `account operation finish refresh` appears in `app.log` before checking storage updates.
- **Unchanged history samples**: `src/history.ts` inserts a new SQLite row only when `status === "ok"` and the cycle or `used` value changes. Unchanged quota percentages do not create a new timestamped SQLite row.
- **`env.reason` visibility**: Host docs specify that the tray Refresh item calls `scheduled(env)` with `env.reason === "manual"`, but `app.log` does not log `scheduled` calls or `env.reason` values. Confirm tray Refresh behavior in the live UI rather than scanning `libmetrixbar.dylib`.
