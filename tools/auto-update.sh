#!/bin/sh
# Keeps a copy of Hornwall up to date on a Mac. Usage: sh tools/auto-update.sh install|uninstall
set -eu

LABEL="com.hornwall.update"
REPO="${HORNWALL_REPO:-https://github.com/sadiq2697/hornwall.git}"
# macOS stops background jobs from reading Documents, Desktop, and Downloads.
DEST="$HOME/Hornwall"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/hornwall-update.log"
DOMAIN="gui/$(id -u)"

stop_job() {
  if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then launchctl bootout "$DOMAIN/$LABEL"; fi
}

case "${1:-}" in
  install)
    [ "$(uname)" = "Darwin" ] || { echo "This works only on a Mac." >&2; exit 1; }
    GIT="$(command -v git)" || { echo "Install git first." >&2; exit 1; }
    if [ -d "$DEST/.git" ]; then
      "$GIT" -C "$DEST" pull --ff-only --quiet
    elif [ -e "$DEST" ]; then
      echo "$DEST already exists and is not a copy of Hornwall. Move it, then try again." >&2
      exit 1
    else
      "$GIT" clone --quiet --branch main "$REPO" "$DEST"
    fi
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$GIT</string><string>-C</string><string>$DEST</string>
    <string>pull</string><string>--ff-only</string><string>--quiet</string>
  </array>
  <key>StartInterval</key><integer>900</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
    stop_job
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "Automatic updates are on. In chrome://extensions, remove the old Hornwall, then load this folder: $DEST"
    ;;
  uninstall)
    stop_job
    rm -f "$PLIST"
    echo "Automatic updates are off. The folder $DEST is still there."
    ;;
  *)
    echo "Usage: sh tools/auto-update.sh install|uninstall" >&2
    exit 1
    ;;
esac
