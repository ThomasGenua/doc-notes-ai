#!/usr/bin/env bash
# Self-hosted runners use a native PostgreSQL client when available. Otherwise
# use the same client image as the CI service, without installing host packages.
set -euo pipefail
[[ ${1:-} == postgres && ${2:-16} =~ ^[0-9]+$ ]] || { echo "Usage: ensure-db-clients.sh postgres [major]"; exit 2; }
major=${2:-16}
tools="psql pg_dump pg_restore pg_isready"
image="postgres:$major"
has_native_clients() {
  for tool in $tools; do
    command -v "$tool" >/dev/null && "$tool" --version | grep -Fq "PostgreSQL) $major." || return 1
  done
}
if has_native_clients; then exit 0; fi

dir=$(mktemp -d "$RUNNER_TEMP/db-clients.XXXXXX")
docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
for t in $tools; do
  cat > "$dir/$t" <<EOF
#!/usr/bin/env bash
mounts=(-v "\$PWD:\$PWD")
[ -n "\${RUNNER_TEMP:-}" ] && mounts+=(-v "\$RUNNER_TEMP:\$RUNNER_TEMP")
[ -n "\${GITHUB_WORKSPACE:-}" ] && [ "\$GITHUB_WORKSPACE" != "\$PWD" ] && mounts+=(-v "\$GITHUB_WORKSPACE:\$GITHUB_WORKSPACE")
envs=(); for v in PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGCONNECT_TIMEOUT; do [ -n "\${!v:-}" ] && envs+=(-e "\$v"); done
exec docker run --rm -i --network host --user "\$(id -u):\$(id -g)" "\${envs[@]}" "\${mounts[@]}" -w "\$PWD" $image $t "\$@"
EOF
  chmod +x "$dir/$t"
done
echo "$dir" >> "$GITHUB_PATH"
