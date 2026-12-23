#!/bin/zsh
# docs/render.sh  renders how-it-works.html for light and dark pages. CHROME names another browser.
cd ${0:a:h}
chrome=${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}
for theme in light dark; do
  $chrome --headless --hide-scrollbars --force-device-scale-factor=2 --window-size=960,500 --screenshot=$PWD/how-it-works-$theme.png "file://$PWD/how-it-works.html#$theme" 2> /dev/null || exit 1
done
