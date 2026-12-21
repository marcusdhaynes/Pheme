#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# Stage the interface FIRST: project.yml references sur/ios/www as a folder
# reference and xcodegen fails if it is absent (deliberately not optional).
# Run #9 shipped a 9,709-byte IPA with no interface in it at all.
rm -rf sur/ios/www
bash sur/tools/stage-interface.sh . sur/ios/www
test -s sur/ios/www/index.html
test -s sur/ios/www/app.js
test ! -e sur/ios/www/news/stories.json
test ! -e sur/ios/www/sw.js
find sur/ios/www -type f | sort
command -v xcodegen >/dev/null || brew install xcodegen
cd sur/ios && xcodegen generate
xcodebuild -project Pheme.xcodeproj -scheme Pheme -sdk iphoneos -destination 'generic/platform=iOS' -configuration Release -derivedDataPath Derived CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
APP=$(find Derived/Build/Products -maxdepth 2 -name '*.app' | head -1); echo "app=$APP"; test -n "$APP"
test -s "$APP/www/index.html" || { echo "www/ did not make it into $APP (XcodeGen folder reference)"; find "$APP" | sort; exit 1; }
rm -rf build/Payload build/Pheme-ios-unsigned.ipa
mkdir -p build/Payload && cp -R "$APP" build/Payload/
(cd build && zip -qr Pheme-ios-unsigned.ipa Payload && rm -rf Payload)
cd ../..
ls -l sur/ios/build/
python3 sur/tools/verify-artifact.py zip sur/ios/build/Pheme-ios-unsigned.ipa \
  --require '^Payload/[^/]+\.app/Pheme$' \
  --require '^Payload/[^/]+\.app/Info\.plist$' \
  --require '^Payload/[^/]+\.app/www/index\.html$' \
  --require '^Payload/[^/]+\.app/www/app\.js$' \
  --require '^Payload/[^/]+\.app/www/styles\.css$' \
  --require '^Payload/[^/]+\.app/www/news-engine\.js$' \
  --require '^Payload/[^/]+\.app/www/data/[^/]+\.json$' \
  --require '^Payload/[^/]+\.app/www/updates/updates\.js$' \
  --forbid 'stories\.json$' \
  --forbid '/www/sw\.js$' \
  --forbid '/www/news/'
