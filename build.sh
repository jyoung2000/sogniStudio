#!/bin/bash
set -eu
B=${BUILD_TOOLS:-/tmp/android-15}
J=${ANDROID_JAR:-/tmp/android-35/android.jar}
APK=${APK_OUT:-../Takechain-0.40.apk}
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
mkdir "$D/classes"
java -jar "${ECJ:-/tmp/ecj.jar}" -classpath "${WS:-/tmp/ws.jar}:${LOG:-/tmp/log.jar}" -proc:none -1.8 -bootclasspath "$J" -d "$D/classes" android/*.java
"$B/d8" --min-api 29 --lib "$J" --output "$D" "$D"/classes/studio/takechain/queue/*.class "${WS:-/tmp/ws.jar}" "${LOG:-/tmp/log.jar}"
manifest=android/AndroidManifest.xml
# Optional parallel install when the owner of a previous signing key is unavailable.
if [ "${TAKECHAIN_PREVIEW:-0}" = 1 ]; then
 # Keep developer previews out of both installed release package names.
 sed -e 's/package="studio.takechain.queue"/package="studio.takechain.preview"/' \
     -e 's/android:name="\./android:name="studio.takechain.queue./g' \
     -e 's/android:label="Takechain Studio"/android:label="Takechain Preview"/' "$manifest" > "$D/AndroidManifest.xml"
 manifest="$D/AndroidManifest.xml"
elif [ "${SIDE_BY_SIDE:-0}" = 1 ]; then
 sed -e 's/package="studio.takechain.queue"/package="studio.takechain.screenwriter"/' \
     -e 's/android:name="\./android:name="studio.takechain.queue./g' \
     -e 's/android:label="Takechain Studio"/android:label="Takechain 2"/' "$manifest" > "$D/AndroidManifest.xml"
 manifest="$D/AndroidManifest.xml"
fi
"$B/aapt" package -f -I "$J" -S android/res -M "$manifest" -A web -F "$D/base.apk"
(cd "$D"; zip -q base.apk classes.dex)
"$B/zipalign" -f 4 "$D/base.apk" "$D/aligned.apk"
"$B/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KPASS --out "$APK" "$D/aligned.apk"
"$B/apksigner" verify --verbose "$APK"
