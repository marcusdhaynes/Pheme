#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
command -v xcodegen >/dev/null || brew install xcodegen
cd sur/ios && xcodegen generate
xcodebuild -project Pheme.xcodeproj -scheme Pheme -sdk iphoneos -destination 'generic/platform=iOS' -configuration Release -derivedDataPath Derived CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
APP=$(find Derived/Build/Products -maxdepth 2 -name '*.app' | head -1); echo "app=$APP"; test -n "$APP"
mkdir -p build/Payload && cp -R "$APP" build/Payload/
cd build && zip -qr Pheme-ios-unsigned.ipa Payload && rm -rf Payload && ls -l
