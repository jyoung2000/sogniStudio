#!/bin/bash
set -eu
B=${BUILD_TOOLS:-/tmp/android-15}
J=${ANDROID_JAR:-/tmp/android-35/android.jar}
APK=${APK_OUT:-../Takechain-0.7.apk}
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
mkdir "$D/classes"
java -jar "${ECJ:-/tmp/ecj.jar}" -classpath "${WS:-/tmp/ws.jar}:${LOG:-/tmp/log.jar}" -proc:none -1.8 -bootclasspath "$J" -d "$D/classes" android/Main.java
"$B/d8" --min-api 29 --lib "$J" --output "$D" "$D"/classes/studio/takechain/queue/*.class "${WS:-/tmp/ws.jar}" "${LOG:-/tmp/log.jar}"
"$B/aapt" package -f -I "$J" -S android/res -M android/AndroidManifest.xml -A web -F "$D/base.apk"
(cd "$D"; zip -q base.apk classes.dex)
"$B/zipalign" -f 4 "$D/base.apk" "$D/aligned.apk"
"$B/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KPASS --out "$APK" "$D/aligned.apk"
"$B/apksigner" verify --verbose "$APK"
