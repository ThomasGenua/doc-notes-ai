#!/usr/bin/env bash
# Puts the database client tools a CI job calls (mysql/mysqladmin, or psql/pg_dump/...) on PATH on a
# self-hosted runner. GitHub's ubuntu images ship them; a self-hosted runner may not.
#   1. use what the runner already has (if new enough),
#   2. else install the distro package when sudo needs no password,
#   3. else add thin wrappers that run the same client from the official image (host networking, so
#      127.0.0.1:<service port> works exactly as it does for a native client).
# Usage: ensure-db-clients.sh mysql | postgres [major]
set -euo pipefail
kind=${1:?mysql or postgres}
case "$kind" in
  mysql)    tools="mysql mysqladmin mysqldump"; pkgs="mysql-client default-mysql-client"; image="mysql:8.0"; major=0 ;;
  postgres) major=${2:-16}; tools="psql pg_dump pg_restore pg_isready"; pkgs="postgresql-client-$major postgresql-client"; image="postgres:$major-alpine" ;;
  *) echo "unknown kind $kind"; exit 2 ;;
esac
ok() {  # every tool is there, and for postgres the client is at least the wanted major
  for t in $tools; do command -v "$t" >/dev/null 2>&1 || return 1; done
  if [ "$kind" = postgres ]; then
    local v; v=$(pg_dump --version | grep -oE '[0-9]+' | head -1)
    [ "${v:-0}" -ge "$major" ] || return 1
  fi
}
show() { for t in $tools; do echo "$t: $(command -v "$t") ($("$t" --version 2>&1 | head -1))"; done; }
if ok; then show; exit 0; fi
if command -v apt-get >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  sudo -n apt-get update -qq >/dev/null 2>&1 || true
  for p in $pkgs; do
    sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$p" >/dev/null 2>&1 && ok && break || true
  done
  # postgresql-client-N installs under /usr/lib/postgresql/N/bin; prefer it over an older default
  [ "$kind" = postgres ] && [ -d "/usr/lib/postgresql/$major/bin" ] && export PATH="/usr/lib/postgresql/$major/bin:$PATH" \
    && echo "/usr/lib/postgresql/$major/bin" >> "$GITHUB_PATH"
  if ok; then echo "installed with apt"; show; exit 0; fi
fi
echo "No usable native $kind client (and no passwordless sudo); using $image through docker"
dir="${RUNNER_TEMP:-/tmp}/db-clients-$kind"; mkdir -p "$dir"
docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
for t in $tools; do
  cat > "$dir/$t" <<EOF
#!/usr/bin/env bash
mounts=(-v "\$PWD:\$PWD" -v /tmp:/tmp)
[ -n "\${RUNNER_TEMP:-}" ] && mounts+=(-v "\$RUNNER_TEMP:\$RUNNER_TEMP")
[ -n "\${GITHUB_WORKSPACE:-}" ] && [ "\$GITHUB_WORKSPACE" != "\$PWD" ] && mounts+=(-v "\$GITHUB_WORKSPACE:\$GITHUB_WORKSPACE")
envs=(); for v in PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGCONNECT_TIMEOUT MYSQL_PWD MYSQL_HOST MYSQL_TCP_PORT; do [ -n "\${!v:-}" ] && envs+=(-e "\$v"); done
exec docker run --rm -i --network host --user "\$(id -u):\$(id -g)" "\${envs[@]}" "\${mounts[@]}" -w "\$PWD" $image $t "\$@"
EOF
  chmod +x "$dir/$t"
done
echo "$dir" >> "$GITHUB_PATH"
export PATH="$dir:$PATH"
show