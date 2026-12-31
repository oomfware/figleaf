#!/bin/sh
# install or remove Figleaf
#
# usage: install.sh [--uninstall]
#
# environment:
#   PREFIX    where to install (default: /usr/local)
#   DESTDIR   staging directory for packaging
set -eu

prefix=${PREFIX:-/usr/local}
destdir=${DESTDIR:-}
source=$(dirname "$(dirname "$(readlink -f "$0")")")

id=dev.oomfware.Figleaf
bin="$destdir$prefix/bin/figleaf"
lib="$destdir$prefix/lib/figleaf"
desktop="$destdir$prefix/share/applications/$id.desktop"
icon="$destdir$prefix/share/icons/hicolor/scalable/apps/$id.svg"
symbolic="$destdir$prefix/share/icons/hicolor/symbolic/apps/$id-symbolic.svg"

update_caches() {
	if [ -n "$destdir" ]; then
		return
	fi
	if command -v gtk-update-icon-cache > /dev/null; then
		gtk-update-icon-cache -qtf "$prefix/share/icons/hicolor" || true
	fi
	if command -v update-desktop-database > /dev/null; then
		update-desktop-database -q "$prefix/share/applications" || true
	fi
}

if [ "${1:-}" = --uninstall ]; then
	rm -rf "$lib"
	rm -f "$bin" "$desktop" "$icon" "$symbolic"
	update_caches
	exit 0
fi

if [ ! -e "$source/dist/main.js" ]; then
	echo "nothing to install; run 'pnpm run build' first" >&2
	exit 1
fi

umask 022
rm -rf "$lib"
install -d "$lib" "$(dirname "$bin")"
install -m644 "$source"/dist/*.js "$lib"
printf '#!/bin/sh\nexec gjs -m "%s/lib/figleaf/main.js" "$@"\n' "$prefix" > "$bin"
chmod 755 "$bin"
install -Dm644 "$source/data/$id.desktop" "$desktop"
install -Dm644 "$source/data/$id.svg" "$icon"
install -Dm644 "$source/data/$id-symbolic.svg" "$symbolic"

update_caches
