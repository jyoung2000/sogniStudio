#!/usr/bin/env bash
# Install Takechain on Unraid. No developer credentials are read by this script.
install_takechain_unraid() (
  set -euo pipefail
  local revision=b82a446f73dbdc7fca34a44ab40d80b02f3e4bf0
  local name=takechain-studio data=/mnt/user/appdata/takechain-studio port=18080
  local label=studio.takechain.unraid.revision image=takechain:0.34-unraid
  local url="http://127.0.0.1:$port" tmp address current attempt interface
  if [[ ! -d /mnt/user/appdata ]]; then
    echo 'Start the Unraid array and make sure /mnt/user/appdata is available.' >&2
    exit 1
  fi
  docker info >/dev/null
  if docker container inspect "$name" >/dev/null 2>&1; then
    current=$(docker inspect --format "{{index .Config.Labels \"$label\"}}" "$name")
    if [[ $current != "$revision" ]]; then
      echo "An existing $name container was found. It has been left unchanged." >&2
      exit 1
    fi
    if [[ $(docker inspect --format '{{.State.Running}}' "$name") != true ]]; then
      docker start "$name" >/dev/null
    fi
  else
    if docker volume inspect takechain-data >/dev/null 2>&1; then
      echo 'Found the earlier takechain-data volume. No new queue created. Check your old container first.' >&2
      exit 1
    fi
    if [[ -L $data || ( -e $data && ! -d $data ) ]]; then
      echo "Expected a regular directory at $data." >&2
      exit 1
    fi
    tmp=$(mktemp -d)
    trap 'rm -rf -- "$tmp"' EXIT
    echo 'Building Takechain 0.34 from the verified GitHub revision…'
    curl --fail --silent --show-error --location --proto '=https' --retry 3 \
      "https://codeload.github.com/jyoung2000/sogniStudio/tar.gz/$revision" -o "$tmp/source.tar.gz"
    mkdir "$tmp/source"
    tar -xzf "$tmp/source.tar.gz" --no-same-owner --strip-components=1 -C "$tmp/source"
    docker build --pull --tag "$image" "$tmp/source"
    if [[ ! -d $data ]]; then
      mkdir -m 0750 "$data"
      printf 'true\n' > "$data/unlimited-only.json"
      chown 99:100 "$data/unlimited-only.json" "$data"
    fi
    docker run --detach --name "$name" --restart unless-stopped --user 99:100 \
      --label "$label=$revision" --publish "127.0.0.1:$port:8080" \
      --mount "type=bind,src=$data,dst=/data" "$image" >/dev/null
  fi
  for attempt in {1..30}; do
    if curl --noproxy '*' -fs --max-time 2 -H 'x-takechain: 1' "$url/status" |
        grep -F '"unlimitedOnly":' >/dev/null; then
      interface=$(ip -4 route show default | awk 'NR==1 {for(i=1;i<NF;i++)if($i=="dev")print $(i+1)}') || interface=''
      address=$(ip -o -4 addr show dev "${interface:-br0}" scope global | awk 'NR==1 {split($4,a,"/"); print a[1]}') || address=''
      echo "Takechain 0.34 is ready. Data directory: $data"
      echo 'On your PC run this in PowerShell and leave the window open:'
      echo "ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:$port:127.0.0.1:$port root@${address:-UNRAID-IP}"
      echo "Open $url on that PC. Save your developer key in Settings and check Unlimited only."
      exit 0
    fi
    sleep 1
  done
  echo "Startup check failed. Inspect the container with docker logs --tail 40 $name" >&2
  exit 1
)
install_takechain_unraid
