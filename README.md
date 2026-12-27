# Toàn cảnh 360

Ứng dụng chụp ảnh toàn cảnh 360° cho điện thoại, gồm cả trên trần và dưới sàn. Xoay máy theo các chấm dẫn hướng, ứng dụng tự chụp, tự ghép thành một ảnh cầu 2:1 (JPEG có thẻ GPano) ngay trong máy.

- `web/`: toàn bộ ứng dụng, HTML và JavaScript thuần, không cần bước dựng. Phải mở qua HTTPS (hoặc localhost) thì trình duyệt mới cho dùng camera.
  - `app.js`: màn hình chụp, xem, lưu. `stitch.js`: so khớp, hiệu chỉnh hướng và tiêu cự, trộn ảnh bằng WebGL2. `math.js`: toán và lưới điểm chụp. `scene.js`: cảnh mẫu và bộ xem 360.
- `android/`: vỏ Android (WebView, Android 10 trở lên). Dựng: `ANDROID_HOME=... android/build.sh`, cần platform 34 và build-tools 34.0.0, ra `ToanCanh360.apk`. Lần đầu script tự tạo khoá ký `key.jks` và `key.pass`; hãy giữ hai file này, chúng không nằm trong git.
- `ios/`: vỏ iPhone (WKWebView, iOS 15 trở lên). Có Mac: mở `ios/ToanCanh360.xcodeproj` bằng Xcode, chọn Team trong Signing & Capabilities, cắm iPhone rồi bấm Run. Không có Mac: GitHub Actions (luồng iOS) dựng file `.ipa` chưa ký, cần ký bằng Apple ID trước khi cài.
- `test/`: kiểm thử bằng camera ảo, cần Node và Playwright: `node test/stitch.cjs <thư mục ra>`, `node test/app.cjs <thư mục ra> demo` (hoặc `live`), `node test/bridge.cjs <ảnh.jpg> <chụp-màn-hình.png>`, `node test/save.cjs <ảnh.jpg> <thư mục ra>` (các tình huống lưu hỏng).
