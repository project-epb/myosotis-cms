#!/bin/sh
# Usage: scripts/wordpress/restore/restore.sh <backup.sql> <export.xml>
#
# For a WordPress site that only exists as a database backup (mysqldump): load it into a throwaway WordPress in
# docker, export WXR, and remove the containers. The export keeps the site's own addresses, so links between posts
# and to uploads are recognised by the import.
set -eu
[ $# -eq 2 ] || { echo "usage: $0 <backup.sql> <export.xml>" >&2; exit 1; }
dump=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
out=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
cd "$(dirname "$0")"

# The backup may name its database (mysqldump --databases) and use any table prefix. The prefix is read from
# `usermeta`, a table only WordPress has: `options` and `posts` also exist in other CMSes sharing the database.
db=$(grep -m1 -o '^USE `[^`]*`' "$dump" | sed 's/^USE `\(.*\)`$/\1/' || true)
prefix=$(grep -m1 -o 'CREATE TABLE `[A-Za-z0-9_]*usermeta`' "$dump" | sed 's/^CREATE TABLE `\(.*\)usermeta`$/\1/' || true)
export WP_DUMP="$dump" WP_DB="${db:-wordpress}" WP_PREFIX="${prefix:-wp_}"
compose() { docker compose -p myocms-wp-restore "$@"; }
trap 'compose down -v >/dev/null 2>&1' EXIT

compose up -d
# MySQL only listens on TCP once the backup is loaded and the init server has restarted.
printf 'loading the backup'
until compose exec -T db mysqladmin ping -h 127.0.0.1 -uroot -proot >/dev/null 2>&1; do printf .; sleep 3; done
echo
compose run --rm -q cli wp core update-db --quiet
compose run --rm -q cli wp export --stdout > "$out"
echo "exported $(grep -c '<item>' "$out") items to $out"
