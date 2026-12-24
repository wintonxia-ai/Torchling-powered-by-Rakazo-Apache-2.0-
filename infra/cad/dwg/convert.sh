#!/bin/sh
set -eu
umask 077
export LC_ALL=C
[ "$#" = 2 ] && [ "$1" = dwg ] || exit 64
cd /tmp
cat > source.dwg
[ "$(wc -c < source.dwg)" -le 209715200 ] || exit 65
/usr/local/bin/dwg2dxf -o drawing.dxf source.dwg >&2
[ -f drawing.dxf ] && [ ! -L drawing.dxf ] || exit 66
size=$(wc -c < drawing.dxf)
[ "$size" -gt 0 ] && [ "$size" -le 15728640 ] || exit 67
sum=$(sha256sum drawing.dxf)
printf 'CAD1 dxf %s %s\n' "$size" "${sum%% *}"
cat drawing.dxf
