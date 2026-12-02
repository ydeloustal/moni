#!/usr/bin/env bash
# Installs (or updates) the Moni nginx server blocks. Run ON THE VPS with sudo, from a copy of this folder:
#
#   scp -r deploy/nginx <admin>@<vps>:/tmp/moni-nginx
#   ssh -t <admin>@<vps> 'sudo bash /tmp/moni-nginx/install.sh'
#
# Backs up the current file, installs the new one, and only reloads nginx if `nginx -t` passes;
# otherwise the backup is restored and nothing changes for visitors.
set -euo pipefail

SRC=$(cd "$(dirname "$0")" && pwd)
DOMAIN=moni.mmi24c04.mmi-troyes.fr
STAMP=$(date +%Y%m%d-%H%M%S)

[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
[ -L /var/www/moni/current ] || { echo "/var/www/moni/current is missing: create a release first" >&2; exit 1; }

missing=0
for f in "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" /etc/letsencrypt/options-ssl-nginx.conf \
  /etc/letsencrypt/ssl-dhparams.pem; do
  [ -e "$f" ] || { echo "missing: $f" >&2; missing=1; }
done
if [ "$missing" = 1 ]; then
  echo "Get the certificate first (without touching any nginx file):" >&2
  echo "  sudo apt install -y python3-certbot-nginx && sudo certbot certonly --nginx -d $DOMAIN" >&2
  exit 1
fi

# Debian layout (sites-available + symlink in sites-enabled), otherwise conf.d.
if [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ]; then
  DEST=/etc/nginx/sites-available/moni.conf
  LINK=/etc/nginx/sites-enabled/moni.conf
else
  DEST=/etc/nginx/conf.d/moni.conf
  LINK=
fi

BACKUP=
if [ -f "$DEST" ]; then
  BACKUP="$DEST.bak-$STAMP"
  cp -a "$DEST" "$BACKUP"
fi
install -m 644 "$SRC/moni.conf" "$DEST"
[ -z "$LINK" ] || ln -sfn "$DEST" "$LINK"

if nginx -t; then
  systemctl reload nginx
  echo "nginx reloaded (${DEST})${BACKUP:+, backup: $BACKUP}"
else
  echo "Configuration test failed: restoring the previous state" >&2
  if [ -n "$BACKUP" ]; then
    cp -a "$BACKUP" "$DEST"
  else
    rm -f "$DEST"
    [ -z "$LINK" ] || rm -f "$LINK"
  fi
  exit 1
fi
