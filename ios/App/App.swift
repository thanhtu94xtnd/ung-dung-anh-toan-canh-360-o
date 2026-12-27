import Photos
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = MainViewController()
        window?.makeKeyAndVisible()
        application.isIdleTimerDisabled = true // không tắt màn hình giữa lúc chụp
        return true
    }
}

/// Phát các file trong thư mục web của app qua toancanh://localhost
final class WebFiles: NSObject, WKURLSchemeHandler {
    static let scheme = "toancanh"
    private let root = Bundle.main.bundleURL.appendingPathComponent("web").standardizedFileURL
    private let types = ["html": "text/html", "js": "text/javascript", "css": "text/css"]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        let data = file.path.hasPrefix(root.path + "/") ? try? Data(contentsOf: file) : nil
        let head = ["Content-Type": (types[file.pathExtension] ?? "application/octet-stream") + "; charset=utf-8", "Content-Length": "\(data?.count ?? 0)"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: data == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: head)!)
        task.didReceive(data ?? Data())
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class MainViewController: UIViewController, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var web: WKWebView!
    private var photo = Data()
    private var name = "toan-canh-360.jpg"
    private var why = ""
    private let haptic = UIImpactFeedbackGenerator(style: .medium)

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(WebFiles(), forURLScheme: WebFiles.scheme)
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let bridge = """
        window.NativeHost = (() => { const p = (op, v = '') => webkit.messageHandlers.host.postMessage({ op, v });
          return { ios: true, begin: n => p('begin', n), chunk: s => p('chunk', s), end: () => p('end'), error: () => p('error'), tap: () => p('tap') }; })();
        """
        config.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "host")
        web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 7 / 255, green: 89 / 255, blue: 95 / 255, alpha: 1)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        view = web
    }
    override func viewDidLoad() { super.viewDidLoad(); start() }
    private func start() { web.load(URLRequest(url: URL(string: "\(WebFiles.scheme)://localhost/index.html")!)) }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }

    // Trang nằm sẵn trong app nên không hỏi thêm; iOS vẫn tự hỏi quyền camera một lần.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.protocol == WebFiles.scheme && type == .camera ? .grant : .deny)
    }
    func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.protocol == WebFiles.scheme ? .grant : .deny)
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.scheme == WebFiles.scheme ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { start() } // hết bộ nhớ: mở lại

    // Nhận JPEG theo từng mảnh base64 rồi lưu nguyên vẹn vào ứng dụng Ảnh (giữ thẻ 360)
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else { return replyHandler(false, nil) }
        let value = body["v"] as? String ?? ""
        switch op {
        case "begin": photo = Data(); name = value; replyHandler(true, nil)
        case "chunk":
            if let part = Data(base64Encoded: value) { photo.append(part); replyHandler(true, nil) } else { replyHandler(nil, "base64") }
        case "tap": haptic.impactOccurred(); replyHandler(true, nil)
        case "end":
            let data = photo, file = name
            photo = Data()
            guard !data.isEmpty else { why = "không có dữ liệu ảnh"; return replyHandler(false, nil) }
            saveToPhotos(data, name: file) { [weak self] error in
                self?.why = error ?? ""
                replyHandler(error == nil, nil)
            }
        case "error": replyHandler(why, nil)
        default: replyHandler(false, nil)
        }
    }
}

/// Hàm tự do, không thuộc MainActor: Photos gọi lại trên luồng nền. `done` luôn chạy trên luồng chính.
private func saveToPhotos(_ data: Data, name: String, done: @escaping (String?) -> Void) {
    PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
        guard status == .authorized || status == .limited else {
            return DispatchQueue.main.async { done("chưa cho phép thêm ảnh, mở Cài đặt > Toàn cảnh 360 > Ảnh") }
        }
        PHPhotoLibrary.shared().performChanges({
            let options = PHAssetResourceCreationOptions()
            options.originalFilename = name
            PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: options)
        }, completionHandler: { ok, error in
            DispatchQueue.main.async { done(ok ? nil : error?.localizedDescription ?? "Photos") }
        })
    }
}
