#!/usr/bin/env bash
set -euo pipefail

REPO="Dafirka/r2modman-pirat"
API_URL="https://api.github.com/repos/${REPO}/releases/latest"
RAW_ICON_URL="https://raw.githubusercontent.com/${REPO}/main/src/assets/icon/256x256.png"
INSTALL_DIR="${HOME}/.local/bin"
APPIMAGE_PATH="${INSTALL_DIR}/r2modman-pirat.AppImage"
UPDATE_CMD="${INSTALL_DIR}/r2modman-pirat-update"
DESKTOP_DIR="${HOME}/.local/share/applications"
DESKTOP_FILE="${DESKTOP_DIR}/r2modman-pirat.desktop"
ICON_DIR="${HOME}/.local/share/icons/hicolor/256x256/apps"
ICON_PATH="${ICON_DIR}/r2modman-pirat.png"
UNINSTALL=0

for arg in "$@"; do
    case "$arg" in
        --uninstall)
            UNINSTALL=1
            ;;
        --help|-h)
            cat <<'EOF'
Install or update r2modman-pirat AppImage for the current user (no sudo required).

Usage:
  curl -fsSL https://raw.githubusercontent.com/Dafirka/r2modman-pirat/main/scripts/install.sh | bash
  curl -fsSL https://raw.githubusercontent.com/Dafirka/r2modman-pirat/main/scripts/install.sh | bash -s -- --uninstall

Installed files:
  ~/.local/bin/r2modman-pirat.AppImage
  ~/.local/bin/r2modman-pirat-update
  ~/.local/share/applications/r2modman-pirat.desktop
EOF
            exit 0
            ;;
        *)
            echo "Unknown argument: $arg" >&2
            exit 1
            ;;
    esac
done

if [ "${UNINSTALL}" -eq 1 ]; then
    rm -f "${APPIMAGE_PATH}" "${UPDATE_CMD}" "${DESKTOP_FILE}" "${ICON_PATH}"
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database "${DESKTOP_DIR}" >/dev/null 2>&1 || true
    fi
    echo "r2modman-pirat was removed from ${INSTALL_DIR}."
    exit 0
fi

DOWNLOADER=""
if command -v curl >/dev/null 2>&1; then
    DOWNLOADER="curl"
elif command -v wget >/dev/null 2>&1; then
    DOWNLOADER="wget"
else
    echo "Error: curl or wget is required." >&2
    exit 1
fi

fetch_stdout() {
    local url="$1"
    if [ "${DOWNLOADER}" = "curl" ]; then
        curl -fsSL -H "User-Agent: r2modman-pirat-installer" "${url}"
    else
        wget -qO- --header="User-Agent: r2modman-pirat-installer" "${url}"
    fi
}

download_file() {
    local url="$1"
    local destination="$2"
    if [ "${DOWNLOADER}" = "curl" ]; then
        curl -fL --retry 3 --retry-delay 1 -H "User-Agent: r2modman-pirat-installer" -o "${destination}" "${url}"
    else
        wget -q --tries=3 --header="User-Agent: r2modman-pirat-installer" -O "${destination}" "${url}"
    fi
}

ARCH="$(uname -m)"
case "${ARCH}" in
    x86_64|amd64)
        ;;
    *)
        echo "Error: r2modman-pirat currently supports x86_64 Linux only (detected: ${ARCH})." >&2
        exit 1
        ;;
esac

mkdir -p "${INSTALL_DIR}" "${DESKTOP_DIR}" "${ICON_DIR}"

echo "Fetching the latest release of ${REPO}..."
RELEASE_JSON="$(fetch_stdout "${API_URL}")" || {
    echo "Error: could not query GitHub releases API. Check your internet connection or try again later." >&2
    exit 1
}

TAG="$(printf '%s' "${RELEASE_JSON}" | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"[^"]*"' | head -n1 | sed -E 's/.*"([^"]*)"$/\1/')"
ASSET_URL="$(printf '%s' "${RELEASE_JSON}" | grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*\.AppImage"' | head -n1 | sed -E 's/.*"([^"]*)"$/\1/')"

if [ -z "${ASSET_URL}" ]; then
    echo "Error: no .AppImage asset was found in the latest release (${TAG:-unknown})." >&2
    exit 1
fi

TMP_FILE="$(mktemp "${INSTALL_DIR}/.r2modman-pirat.XXXXXX.AppImage")"
cleanup() {
    rm -f "${TMP_FILE}"
}
trap cleanup EXIT

echo "Downloading ${TAG:-latest} AppImage..."
download_file "${ASSET_URL}" "${TMP_FILE}"
chmod +x "${TMP_FILE}"
mv -f "${TMP_FILE}" "${APPIMAGE_PATH}"
trap - EXIT
chmod +x "${APPIMAGE_PATH}"

if download_file "${RAW_ICON_URL}" "${ICON_PATH}" >/dev/null 2>&1; then
    :
else
    rm -f "${ICON_PATH}"
    echo "Note: icon download failed; the desktop shortcut will use a generic icon."
fi

USE_EXTRACT=0
if [ ! -e /dev/fuse ] || [ ! -r /dev/fuse ] || { ! command -v fusermount3 >/dev/null 2>&1 && ! command -v fusermount >/dev/null 2>&1; }; then
    USE_EXTRACT=1
fi
if [ "${APPIMAGE_EXTRACT_AND_RUN:-0}" = "1" ] || [ "${FORCE_EXTRACT:-0}" = "1" ]; then
    USE_EXTRACT=1
fi

if [ "${USE_EXTRACT}" -eq 1 ]; then
    EXEC_LINE="Exec=\"${APPIMAGE_PATH}\" --appimage-extract-and-run %U"
    echo "FUSE was not detected; the launcher will use --appimage-extract-and-run."
else
    EXEC_LINE="Exec=\"${APPIMAGE_PATH}\" %U"
fi

if [ -f "${ICON_PATH}" ]; then
    ICON_LINE="Icon=${ICON_PATH}"
else
    ICON_LINE="Icon=application-x-executable"
fi

cat > "${DESKTOP_FILE}" <<EOF
[Desktop Entry]
Type=Application
Name=r2modman-pirat
Comment=Mod manager for Thunderstore games
${EXEC_LINE}
${ICON_LINE}
Terminal=false
Categories=Game;
MimeType=x-scheme-handler/ror2mm;
StartupNotify=true
EOF
chmod 644 "${DESKTOP_FILE}"

cat > "${UPDATE_CMD}" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
REPO="Dafirka/r2modman-pirat"
API_URL="https://api.github.com/repos/${REPO}/releases/latest"
INSTALL_DIR="${HOME}/.local/bin"
APPIMAGE_PATH="${INSTALL_DIR}/r2modman-pirat.AppImage"

if command -v curl >/dev/null 2>&1; then
    DOWNLOADER="curl"
elif command -v wget >/dev/null 2>&1; then
    DOWNLOADER="wget"
else
    echo "Error: curl or wget is required." >&2
    exit 1
fi

fetch_stdout() {
    if [ "${DOWNLOADER}" = "curl" ]; then
        curl -fsSL -H "User-Agent: r2modman-pirat-updater" "$1"
    else
        wget -qO- --header="User-Agent: r2modman-pirat-updater" "$1"
    fi
}

download_file() {
    if [ "${DOWNLOADER}" = "curl" ]; then
        curl -fL --retry 3 --retry-delay 1 -H "User-Agent: r2modman-pirat-updater" -o "$2" "$1"
    else
        wget -q --tries=3 --header="User-Agent: r2modman-pirat-updater" -O "$2" "$1"
    fi
}

mkdir -p "${INSTALL_DIR}"
RELEASE_JSON="$(fetch_stdout "${API_URL}")"
ASSET_URL="$(printf '%s' "${RELEASE_JSON}" | grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*\.AppImage"' | head -n1 | sed -E 's/.*"([^"]*)"$/\1/')"
TAG="$(printf '%s' "${RELEASE_JSON}" | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"[^"]*"' | head -n1 | sed -E 's/.*"([^"]*)"$/\1/')"
if [ -z "${ASSET_URL}" ]; then
    echo "Error: no .AppImage asset was found in the latest release." >&2
    exit 1
fi

TMP_FILE="$(mktemp "${INSTALL_DIR}/.r2modman-pirat-update.XXXXXX.AppImage")"
trap 'rm -f "${TMP_FILE}"' EXIT
download_file "${ASSET_URL}" "${TMP_FILE}"
chmod +x "${TMP_FILE}"
mv -f "${TMP_FILE}" "${APPIMAGE_PATH}"
chmod +x "${APPIMAGE_PATH}"
trap - EXIT
echo "r2modman-pirat updated to ${TAG:-latest}."
EOF
chmod +x "${UPDATE_CMD}"

if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${DESKTOP_DIR}" >/dev/null 2>&1 || true
fi

echo "Installed r2modman-pirat ${TAG:-latest} to ${APPIMAGE_PATH}"
echo "Update later with: ${UPDATE_CMD}"
if [ "${USE_EXTRACT}" -eq 1 ]; then
    echo "No FUSE detected: launch with '${APPIMAGE_PATH} --appimage-extract-and-run' (the .desktop shortcut already does this)."
fi
