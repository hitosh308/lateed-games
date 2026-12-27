#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  echo "Usage: sh deploy-static.sh APPROVED_COMMIT APPROVED_RELEASE_JSON_SHA256" >&2
  exit 1
fi

tools=$(CDPATH='' cd -P "$(dirname "$0")" && pwd -P)
home=$(CDPATH='' cd -P "$HOME" && pwd -P)
site="$home/lateed-games-releases/$1"
web="$home/www/lateed-games"

# Verify the complete staged release before touching the live site.
php "$tools/verify-release.php" "$site" "$1" "$2"
test "$(CDPATH='' cd -P "$web" && pwd -P)" = "$web"
for dir in _astro ja en; do
  test ! -L "$web/$dir"
done

cd "$site/static"
rsync -a --checksum --delay-updates --chmod=D755,F644 _astro/ "$web/_astro/"
for lang in ja en; do
  rsync -a --checksum --delay-updates --delete-delay --chmod=D755,F644 "$lang/" "$web/$lang/"
done
rsync -a --checksum --delay-updates --chmod=F644 index.html 404.html "$web/"
rsync -a --checksum --delay-updates --chmod=F644 "$site/release.json" "$web/"
