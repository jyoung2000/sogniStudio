#!/usr/bin/env bash
# Run in the Unraid terminal. The caller passes the same SHA used to fetch this file.
install_takechain_unraid() (
  set -euo pipefail
  umask 077
  local revision=${1:-} lan=${TAKECHAIN_LAN_IP:-} name=takechain-studio
  local label=studio.takechain.unraid.revision image=takechain:0.35-unraid network=takechain-private
  local data=/mnt/user/appdata/takechain-studio access=/mnt/user/appdata/takechain-access
  local tmp old='' backup='' mounted running=false pending=false moved=false replace=false
  local user password again attempt
  fail(){ echo "$*" >&2; exit 1; }
  [[ $revision =~ ^[0-9a-f]{40}$ ]] || fail 'Supply the full GitHub commit ID.'
  [[ -d /mnt/user/appdata ]] || fail 'Start the array and check the appdata share.'
  [[ $lan =~ ^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)[0-9.]+$ ]] &&
    ip -o -4 addr show | awk '{print $4}' | cut -d/ -f1 | grep -Fx "$lan" >/dev/null ||
    fail 'Set TAKECHAIN_LAN_IP to a private IPv4 address on this server.'
  for folder in "$data" "$access"; do
    [[ ! -L $folder && ( ! -e $folder || -d $folder ) ]] || fail "Check $folder before upgrading."
  done
  docker info >/dev/null
  if docker container inspect "$name" >/dev/null 2>&1; then
    old=$(docker inspect --format "{{index .Config.Labels \"$label\"}}" "$name")
    mounted=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$name")
    [[ $old =~ ^[0-9a-f]{40}$ && $mounted == "$data" && -d $data ]] ||
      fail 'Existing container has a different installation or data mount. Left unchanged.'
    running=$(docker inspect --format '{{.State.Running}}' "$name")
  elif docker volume inspect takechain-data >/dev/null 2>&1; then
    fail 'Found a legacy takechain-data volume. Check its contents before installing.'
  fi

  tmp=$(mktemp -d)
  cleanup(){
    local result=$?
    set +e
    if [[ $pending == true ]]; then
      if [[ $replace == true ]]; then docker rm -f "$name" >/dev/null 2>&1; fi
      if [[ $moved == true ]]; then
        docker rename "$backup" "$name"
        docker update --restart=unless-stopped "$name" >/dev/null
      fi
      if [[ $running == true ]]; then docker start "$name" >/dev/null; fi
      echo 'Upgrade interrupted. Check docker ps -a and the previous installation.' >&2
    fi
    rm -rf -- "$tmp"
    exit "$result"
  }
  trap cleanup EXIT
  trap 'exit 130' INT TERM
  echo "Building Takechain 0.35 from $revision"
  curl -fsSL --proto '=https' --retry 3 "https://codeload.github.com/jyoung2000/sogniStudio/tar.gz/$revision" -o "$tmp/source.tar.gz"
  mkdir "$tmp/source"
  tar -xzf "$tmp/source.tar.gz" --no-same-owner --strip-components=1 -C "$tmp/source"
  docker build --pull --tag "$image" "$tmp/source"
  docker network inspect "$network" >/dev/null 2>&1 || docker network create "$network" >/dev/null
  if [[ ! -d $data ]]; then
    mkdir -m 0750 "$data"
    printf 'true\n' > "$data/unlimited-only.json"
    chown 99:100 "$data/unlimited-only.json" "$data"
  fi
  mkdir -p "$access"
  chmod 700 "$access"
  chown 99:100 "$access"
  if [[ ! -s $access/lan.key || ! -s $access/lan.crt ]] ||
     ! openssl x509 -in "$access/lan.crt" -noout -checkend 604800 >/dev/null ||
     ! openssl x509 -in "$access/lan.crt" -noout -ext subjectAltName | grep -F "IP Address:$lan" >/dev/null; then
    openssl req -x509 -newkey rsa:3072 -nodes -days 365 -subj /CN=Takechain \
      -addext "subjectAltName=IP:$lan" -keyout "$access/lan.key" -out "$access/lan.crt"
    chown 99:100 "$access/lan.key" "$access/lan.crt"
  fi
  if [[ ! -s $access/login.json || ${RESET_LOGIN:-0} == 1 ]]; then
    read -r -p 'Studio username [admin] ' user </dev/tty
    user=${user:-admin}
    IFS= read -rs -p 'New Studio password (14–128 characters) ' password </dev/tty; echo
    IFS= read -rs -p 'Repeat password ' again </dev/tty; echo
    [[ $password == "$again" ]] || fail 'Passwords differ. Container left unchanged.'
    printf '%s\n%s\n' "$user" "$password" | docker run --rm -i --network none --user 99:100 \
      --env TAKECHAIN_HTTPS_DIR=/access --mount "type=bind,src=$access,dst=/access" \
      --entrypoint node "$image" /credentials.cjs
    unset password again
  fi
  if [[ $running == true ]]; then
    docker exec "$name" node -e '
      (async()=>{
        const url="http://127.0.0.1:8080/"
        const modern=!!process.env.TAKECHAIN_HTTPS_DIR
        const r=await fetch(url+(modern?"health":"status"),{headers:{"x-takechain":"1"},signal:AbortSignal.timeout(6000)})
        const data=await r.json()
        if(!r.ok||(modern?data.busy:data.running)!==false)process.exit(1)
      })().catch(()=>process.exit(1))' || fail 'Queue busy or unavailable. Wait until idle before upgrading.'
  fi
  pending=true
  if [[ -n $old ]]; then
    backup="$name-backup-$(date +%Y%m%d-%H%M%S)-$$"
    if [[ $running == true ]]; then docker stop -t 45 "$name" >/dev/null; fi
    docker rename "$name" "$backup"
    moved=true
    docker update --restart=no "$backup" >/dev/null
  fi
  docker create --name "$name" --user 99:100 --network "$network" --restart unless-stopped \
    --label "$label=$revision" --publish "$lan:18080:8082" --publish "$lan:18443:8443" \
    --env TAKECHAIN_LAN_IP="$lan" --env TAKECHAIN_HTTPS_DIR=/access \
    --mount "type=bind,src=$data,dst=/data" --mount "type=bind,src=$access,dst=/access" "$image" >/dev/null
  replace=true
  docker start "$name" >/dev/null
  for attempt in {1..35}; do
    if curl --noproxy '*' -fs --max-time 3 --cacert "$access/lan.crt" "https://$lan:18443/" | grep -F 'name="username"' >/dev/null &&
       docker exec "$name" node -e 'fetch("http://127.0.0.1:8080/health").then(r=>r.json()).then(h=>{if(h.version!=="0.35"||h.unlimitedOnly!==true)process.exit(1)})'; then
      pending=false
      echo "Takechain 0.35 ready at https://$lan:18443/ (http://$lan:18080 redirects there)"
      echo 'Check this SHA-256 fingerprint in the browser before signing in.'
      openssl x509 -in "$access/lan.crt" -noout -fingerprint -sha256
      echo "Data remains in $data"
      if [[ -n $backup ]]; then echo "Previous container stopped as $backup. Do not run both on the same data."; fi
      echo 'Tunnel origin on takechain-private is http://takechain-studio:8081. Configure Cloudflare Access first.'
      exit 0
    fi
    sleep 1
  done
  docker logs --tail 15 "$name" >&2
  fail 'Startup failed. Restoring the previous container.'
)
install_takechain_unraid "$@"
