#!/bin/bash
# Shows the display full screen with cage (a one-window Wayland compositor).
# Run by kiosk.service on tty1, with no desktop session.

# ?kiosk hides the mouse cursor; leave it out to see one.
KIOSK_URL="${KIOSK_URL:-http://localhost:3000/?kiosk}"

# Wait up to a minute for the server instead of sleeping a fixed time.
for _ in {1..60}; do
    curl -sf -o /dev/null "$KIOSK_URL" && break
    sleep 1
done

# cage draws an arrow of its own whenever the Pi reports a pointing device, which
# HDMI remote control does even with no mouse. cursors/ holds an invisible one.
if [[ "$KIOSK_URL" == *"?kiosk"* ]]; then
    XCURSOR_PATH="$(cd "$(dirname "$0")" && pwd)/cursors"
    export XCURSOR_PATH
fi

exec cage -- chromium \
    --kiosk \
    --ozone-platform=wayland \
    --noerrdialogs \
    --no-first-run \
    --disable-pinch \
    --overscroll-history-navigation=0 \
    --disk-cache-dir=/tmp/chromium-cache \
    --disk-cache-size=20971520 \
    --enable-low-end-device-mode \
    --js-flags="--max-old-space-size=128" \
    "$KIOSK_URL"
