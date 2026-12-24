#!/bin/bash
# The live browsing tests' "site window": a normal Chromium (the engine of WebView2, the app's browser on Windows)
# under Xvfb, with the DevTools port on 127.0.0.1 for web-app/src/bastywin/browse/__tests__/cdpEngine.ts. No automation or
# stealth flags (owner 12-24: never get around bot checks); --no-sandbox only because it runs as root in a container.
#   browse_chrome.sh start [PORT] [IMAGE]    browse_chrome.sh stop
# Chromium comes from the Playwright cache (~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome).
set -euo pipefail
NAME=${BROWSE_CHROME_NAME:-bw-browse-chrome}
case "${1:-start}" in
  stop) docker rm -f "$NAME" >/dev/null 2>&1 || true; exit 0 ;;
esac
PORT=${2:-9222}
IMAGE=${3:-bastywin-build}
CHROME_DIR=$(dirname "$(ls -d ~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome | sort | tail -1)")
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --network host --dns 192.168.1.1 --shm-size 1g -v "$CHROME_DIR:/chrome:ro" "$IMAGE" bash -c "
  (apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq libnss3 libasound2t64 fonts-dejavu-core >/dev/null 2>&1) || true
  Xvfb :99 -screen 0 1280x900x24 >/dev/null 2>&1 &
  sleep 1
  export DISPLAY=:99
  exec nice -n 10 /chrome/chrome --no-sandbox --disable-gpu --no-first-run --no-default-browser-check --password-store=basic \
    --remote-debugging-address=127.0.0.1 --remote-debugging-port=$PORT --user-data-dir=/tmp/chrome-profile \
    --window-size=1280,900 --lang=en-US about:blank" >/dev/null
for _ in $(seq 1 90); do curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null && { echo "chrome ready on :$PORT"; exit 0; }; sleep 2; done
echo "chrome did not start"; docker logs "$NAME" | tail -20; exit 1
