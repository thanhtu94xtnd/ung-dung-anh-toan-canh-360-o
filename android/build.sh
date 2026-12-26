#!/bin/bash
# Dựng APK không cần Gradle. Cần JDK 17+ và ANDROID_HOME có platforms/android-34, build-tools/34.0.0
set -euo pipefail; cd "$(dirname "$0")"
BT=$ANDROID_HOME/build-tools/34.0.0; JAR=$ANDROID_HOME/platforms/android-34/android.jar; O=build; rm -rf $O; mkdir -p $O/{cls,dex,assets}
cp -r ../web $O/assets/web
$BT/aapt2 compile --dir res -o $O/res.zip
$BT/aapt2 link -I $JAR --manifest AndroidManifest.xml -A $O/assets -o $O/a.apk $O/res.zip
javac -parameters -nowarn --release 11 -cp $JAR -d $O/cls $(find src -name '*.java')
$BT/d8 --release --min-api 29 --lib $JAR --output $O/dex $(find $O/cls -name '*.class')
(cd $O/dex && zip -qj ../a.apk classes.dex)
$BT/zipalign -f 4 $O/a.apk $O/b.apk
# khoá ký và mật khẩu chỉ nằm trong máy, không đưa lên git; giữ lại để cập nhật được bản đã cài
[ -f key.pass ] || (umask 077; head -c 24 /dev/urandom | base64 | tr -d '/+=\n' > key.pass)
[ -f key.jks ] || keytool -genkeypair -keystore key.jks -storepass:file key.pass -alias k -keyalg RSA -keysize 2048 -validity 10000 -dname CN=ToanCanh360 >/dev/null 2>&1
$BT/apksigner sign --ks key.jks --ks-pass file:key.pass --out ../ToanCanh360.apk $O/b.apk
$BT/apksigner verify --print-certs ../ToanCanh360.apk | head -1; ls -l ../ToanCanh360.apk
