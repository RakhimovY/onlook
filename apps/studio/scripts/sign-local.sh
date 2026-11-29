#!/bin/sh
# Signs a built app with the stable local identity, so keychain trust survives rebuilds.
# Usage: sh apps/studio/scripts/sign-local.sh "release/mac-arm64/Onlook Source.app"
set -eu
app="${1:?usage: sign-local.sh <app bundle>}"
here="$(cd "$(dirname "$0")/.." && pwd)"
identity="${ONLOOK_SIGN_IDENTITY:-Onlook Local Signing}"
[ -d "$app" ] || { echo "no app bundle at $app" >&2; exit 1; }
codesign --force --deep --options runtime --entitlements "$here/build/entitlements.mac.plist" --sign "$identity" "$app"
codesign --verify --deep --strict "$app"
codesign -dv --verbose=4 "$app" 2>&1 | grep -E '^(Identifier|Authority|Signature)'
