#!/bin/sh
# H0 template. Do not run a verifier supplied by the untrusted payload.
set -eu
umask 077
[ "$(uname -s)" = Linux ] || exit 1
[ "$#" -eq 2 ] || { echo "Usage: linux-install.sh PAYLOAD SIGNATURE" >&2; exit 2; }
# A future signed distribution supplies a trusted, platform-specific verifier
# with a pinned release key. Until then installation fails closed.
verify=/usr/libexec/torchling/verify-linux
[ -x "$verify" ] || { echo "Linux release verification unavailable" >&2; exit 1; }
"$verify" "$1" "$2" "$(uname -m)"
dest="$HOME/.local/lib/torchling-runtime"
mkdir -p "$HOME/.local/lib"
mkdir "$dest"
for file in node main.mjs torchling-runtime manifest.json sbom.json LICENSE NOTICE NODE-LICENSE ZOD-LICENSE; do
  cp "$1/$file" "$dest/$file"
done
"$verify" "$dest" "$2" "$(uname -m)"
chmod 700 "$dest/node" "$dest/torchling-runtime"
"$dest/torchling-runtime" version
"$dest/torchling-runtime" doctor
