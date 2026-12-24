#!/bin/bash
# The live browsing tests' "site window": a normal Chromium (the engine of WebView2, the app's browser on Windows)
# under Xvfb, driven by web-app/src/bastywin/browse/__tests__/cdpEngine.ts over DevTools.
#
# EVERYTHING GOES THROUGH TOR (owner 12-24 12:28: nothing of ours may be visible from our own machines' addresses).
# Chromium runs on an internal Docker network (no route to the internet); the only thing it can reach is the Tor
# container, which is its proxy for every request (pages, DNS, and Chromium's own background traffic, which is also
# switched off). A site that refuses Tor simply fails: there is no direct route to fall back to.
#
# No automation or stealth flags (owner 12-24: never get around bot checks); --no-sandbox only because it runs as
# root in a container.
#
#   browse_chrome.sh start      prints the env for the tests: BROWSE_NET (docker --network), BROWSE_CDP, BROWSE_TOR
#   browse_chrome.sh open [PORT] Chromium on the host network with no proxy of its own: each test context picks its
#                               route (BROWSE_TOR, or BROWSE_DIRECT = e.g. an ssh -D tunnel through our Russian server
#                               for Belarusian and Russian sites: geography only, never to get around a bot check)
#   browse_chrome.sh stop
#
# Image: bw-browse-img = bastywin-build + tor, libnss3, libasound2t64, fonts-dejavu-core, xvfb (apt, once).
# Chromium comes from the Playwright cache (~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome).
set -euo pipefail
NET=${BROWSE_NET:-bw-browse-int}
CHROME=${BROWSE_CHROME_NAME:-bw-browse-chrome}
TOR=${BROWSE_TOR_NAME:-bw-browse-tor}
IMAGE=${BROWSE_IMAGE:-bw-browse-img}
case "${1:-start}" in
  stop)
    docker rm -f "$CHROME" "$CHROME-open" "$TOR" >/dev/null 2>&1 || true
    docker network rm "$NET" >/dev/null 2>&1 || true
    exit 0 ;;
  open)
    PORT=${2:-9233}
    CHROME_DIR=$(dirname "$(ls -d ~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome | sort | tail -1)")
    docker rm -f "$CHROME-open" >/dev/null 2>&1 || true
    docker run -d --name "$CHROME-open" --network host --shm-size 1g -v "$CHROME_DIR:/chrome:ro" "$IMAGE" bash -c "
      Xvfb :98 -screen 0 1280x900x24 >/dev/null 2>&1 &
      sleep 1
      export DISPLAY=:98
      exec nice -n 10 /chrome/chrome --no-sandbox --disable-gpu --no-first-run --no-default-browser-check --password-store=basic \
        --disable-background-networking --disable-component-update --disable-sync --no-pings --disable-domain-reliability \
        --remote-debugging-port=$PORT --user-data-dir=/tmp/chrome-profile --window-size=1280,900 --lang=en-US about:blank" >/dev/null
    for _ in $(seq 1 60); do curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null && { echo "BROWSE_NET=host BROWSE_CDP=http://127.0.0.1:$PORT"; exit 0; }; sleep 2; done
    echo "chrome did not start"; docker logs "$CHROME-open" | tail -20; exit 1 ;;
esac
CHROME_DIR=$(dirname "$(ls -d ~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome | sort | tail -1)")
docker rm -f "$CHROME" "$TOR" >/dev/null 2>&1 || true
docker network inspect "$NET" >/dev/null 2>&1 || docker network create --internal "$NET" >/dev/null

# Tor: on the normal bridge (to reach Tor relays) and on the internal network (for Chromium)
docker run -d --name "$TOR" --dns 192.168.1.1 "$IMAGE" \
  tor --SocksPort 0.0.0.0:9050 --SocksPolicy "accept 172.16.0.0/12,accept 10.0.0.0/8,reject *" \
      --DataDirectory /tmp/tor >/dev/null
docker network connect "$NET" "$TOR"
TOR_IP=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" "$TOR")
for _ in $(seq 1 90); do docker logs "$TOR" 2>&1 | grep -q "Bootstrapped 100%" && break; sleep 2; done
docker logs "$TOR" 2>&1 | grep -q "Bootstrapped 100%" || { echo "tor did not connect"; docker logs "$TOR" | tail -5; exit 1; }

# Chromium: internal network only; Tor is the proxy for everything, no local name lookups
docker run -d --name "$CHROME" --network "$NET" --shm-size 1g -v "$CHROME_DIR:/chrome:ro" "$IMAGE" bash -c "
  Xvfb :99 -screen 0 1280x900x24 >/dev/null 2>&1 &
  sleep 1
  export DISPLAY=:99
  exec nice -n 10 /chrome/chrome --no-sandbox --disable-gpu --no-first-run --no-default-browser-check --password-store=basic \
    --proxy-server=socks5://$TOR_IP:9050 --host-resolver-rules='MAP * ~NOTFOUND , EXCLUDE $TOR_IP' \
    --disable-background-networking --disable-component-update --disable-sync --no-pings --disable-domain-reliability \
    --remote-debugging-port=9222 --user-data-dir=/tmp/chrome-profile \
    --window-size=1280,900 --lang=en-US about:blank" >/dev/null
# DevTools listens on 127.0.0.1 only (Chromium ignores other addresses now): the tests run in a container that
# shares Chromium's network namespace (so they too have no route to the internet)
for _ in $(seq 1 60); do
  if docker run --rm --network "container:$CHROME" "$IMAGE" curl -sf "http://127.0.0.1:9222/json/version" >/dev/null 2>&1; then
    echo "BROWSE_NET=container:$CHROME BROWSE_CDP=http://127.0.0.1:9222 BROWSE_TOR=socks5://$TOR_IP:9050"
    exit 0
  fi
  sleep 2
done
echo "chrome did not start"; docker logs "$CHROME" | tail -20; exit 1
