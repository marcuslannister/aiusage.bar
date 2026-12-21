#!/bin/sh
# Update the installed AI Usage dashboard in Metrix.Bar in place. The instance ID, settings, and
# widgets stay. Importing the .bar in the app adds a second instance instead.
# Usage: scripts/update-in-place.sh [path/to/aiusage.bar]   (quit Metrix.Bar first)
set -eu

ID=aiusage # manifest id
SRC="${1:-$(dirname "$0")/../dist/aiusage.bar}"
D="${METRIX_DIR:-$HOME/Library/Application Support/Metrix.Bar}"

[ -f "$SRC" ] || { echo "Missing $SRC. Run pnpm build first." >&2; exit 1; }
head -c 400 "$SRC" | grep -q "id=\"$ID\"" || { echo "$SRC is not the $ID dashboard." >&2; exit 1; }
if pgrep -x Metrix.Bar >/dev/null; then echo "Quit Metrix.Bar first." >&2; exit 1; fi

INST=$(jq -r --arg id "$ID" '.instances | to_entries[] | select(.value.dashboardId == $id) | .key' "$D/instances.json")
[ -n "$INST" ] && [ "$(printf '%s\n' "$INST" | wc -l)" -eq 1 ] || {
  echo "Expected exactly one installed $ID instance, found: ${INST:-none}" >&2
  exit 1
}

# Build the new registry first, so a jq failure changes nothing.
jq --arg id "$INST" --arg src "$(base64 -i "$SRC" | tr -d '\n')" '.instances[$id].sourceCode = $src' \
  "$D/instances.json" > "$D/instances.json.new"

BK="$D.bak-$(date +%Y%m%d-%H%M%S)"
cp -a "$D" "$BK"
cp "$SRC" "$D/Dashboards/$INST.bar"
mv -f "$D/instances.json.new" "$D/instances.json"
echo "Updated $INST. Backup: $BK"
