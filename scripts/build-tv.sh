#!/bin/bash
# Packages the TV app, then installs and starts it.
#   bash scripts/build-tv.sh               -> install on the default ares device
#   bash scripts/build-tv.sh tv            -> install on the ares device named "tv" (see ares-setup-device --list)
#   bash scripts/build-tv.sh --package     -> only build dist/*.ipk (install it e.g. with webOS Dev Manager)
#   bash scripts/build-tv.sh tv --my       -> also include your own device ID (your own TV only, never share!)
# App id: com.anyonetv.player
# Output: dist/AnyoneTV_<version>.ipk or dist/AnyoneTV_<version>_my.ipk
#   (older packages stay in dist/, a package with the same name is overwritten)
# By default the package contains no personal data; you sign in on the TV, in the app.
set -e
cd "$(dirname "$0")/.."
OWN=""
PKG_ONLY=""
ARGS=()
for a in "$@"; do
  case "$a" in
    --my) OWN=1 ;;
    --package) PKG_ONLY=1 ;;
    *) ARGS+=("$a") ;;
  esac
done
DEVICE="${ARGS[0]}"
DEV_ARGS=()
[ -n "$DEVICE" ] && DEV_ARGS=(-d "$DEVICE")

command -v ares-package >/dev/null || { echo "webOS CLI not found (npm install -g @webos-tools/cli)"; exit 1; }

APP_ID=com.anyonetv.player

node scripts/make-tv-config.mjs ${OWN:+--my}
node scripts/stage-brand.mjs
rm -rf build/out && mkdir -p build/out dist
ares-package build/app build/service -o build/out
VER=$(node -p "require('./build/app/appinfo.json').version")
IPK="dist/AnyoneTV_${VER}${OWN:+_my}.ipk"
mv build/out/*.ipk "$IPK"
echo "Package: $IPK"
if [ -n "$PKG_ONLY" ]; then echo "Install it with webOS Dev Manager (Apps -> Install -> this file)."; exit 0; fi
ares-install "${DEV_ARGS[@]}" "$IPK"
ares-launch "${DEV_ARGS[@]}" "$APP_ID"
echo "Done. Logs: ares-inspect ${DEVICE:+-d $DEVICE }--app $APP_ID  (app)"
