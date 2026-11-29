#!/bin/sh
# Puts an `onlook` launcher in ~/.local/bin that runs the CLI from the stable checkout (ONLOOK_REPO, default ~/projects/onlook).
set -eu
repo="${ONLOOK_REPO:-$HOME/projects/onlook}"
cli="$repo/apps/studio/scripts/onlook.ts"
bun="$(command -v bun)" || { echo "bun is not on PATH" >&2; exit 1; }
[ -f "$cli" ] || { echo "no CLI at $cli; check out the repo there and run bun install" >&2; exit 1; }
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$bun" "$cli" > "$HOME/.local/bin/onlook"
chmod +x "$HOME/.local/bin/onlook"
echo "installed $HOME/.local/bin/onlook -> $cli"
