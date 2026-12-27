@echo off
setlocal EnableExtensions
set "REPO=Dafirka/r2modman-pirat"
set "API_URL=https://api.github.com/repos/%REPO%/releases/latest"
set "DOWNLOAD_DIR=%TEMP%\r2modman-pirat-install"
set "INSTALLER_PATH=%DOWNLOAD_DIR%\r2modman-pirat-Setup.exe"

if not exist "%DOWNLOAD_DIR%" mkdir "%DOWNLOAD_DIR%"

echo Fetching the latest release of %REPO%...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; $release = Invoke-RestMethod -Uri '%API_URL%' -Headers @{ 'User-Agent' = 'r2modman-pirat-installer'; 'Accept' = 'application/vnd.github+json' }; $asset = $release.assets | Where-Object { $_.name -match '(?i)Setup.*\.exe$' } | Select-Object -First 1; if (-not $asset) { $asset = $release.assets | Where-Object { $_.name -match '(?i)\.exe$' } | Select-Object -First 1 }; if (-not $asset) { throw 'No Windows Setup.exe asset found in the latest release.' }; Write-Host ('Downloading ' + $asset.name + ' (' + $release.tag_name + ')'); Invoke-WebRequest -Uri $asset.browser_download_url -OutFile '%INSTALLER_PATH%' -Headers @{ 'User-Agent' = 'r2modman-pirat-installer' }; Write-Host 'Launching installer for the current user (no administrator rights required)...'; Start-Process -FilePath '%INSTALLER_PATH%' -Wait"
if errorlevel 1 (
    echo.
    echo Failed to download or start the r2modman-pirat installer.
    echo You can download Setup.exe manually from:
    echo https://github.com/%REPO%/releases/latest
    exit /b 1
)

echo Installation finished.
exit /b 0
