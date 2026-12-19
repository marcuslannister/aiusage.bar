# Changelog

## Unreleased

- Added an option to show Claude usage from a local status line file without reading Claude credentials or calling the Claude API.
- Fixed a false refresh warning when the dashboard reads unchanged Claude usage data more than 10 minutes old.
- Fixed missing Claude usage when `~/.claude/.credentials.json` holds an expired token or no token: the dashboard now uses a live token from Claude Code's Keychain item.
- Changed the dashboard to never renew Claude Code's own Keychain token. When that token has expired, the panel tells you to use Claude Code once to renew it.
- Added the weekly window to each ring of the large widget.
