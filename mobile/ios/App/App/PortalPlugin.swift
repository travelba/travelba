import Capacitor
import LocalAuthentication
import Security
import UIKit
import UserNotifications
import VisionKit
import WebKit

@objc(PortalPlugin)
public class PortalPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PortalPlugin"
    public let jsName = "Portal"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "canUnlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "armLiveActivities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncWidgets", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveUnlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readUnlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearUnlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveVaultKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readVaultKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearVaultKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "addCalendarEvents", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "capabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBadge", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanDocument", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "consumeLaunchPath", returnType: CAPPluginReturnPromise),
    ]

    private var scanner: DocumentScanner?

    override public func load() {
        bridge?.notificationRouter.localNotificationHandler = LocalNotificationHandler.shared
    }

    /// Fonctions natives de ce binaire, lues par lib/native/portal.ts.
    @objc func capabilities(_ call: CAPPluginCall) {
        var features = ["haptics", "badge", "reminders", "quickActions", "pullToRefresh"]
        if VNDocumentCameraViewController.isSupported { features.append("documentScan") }
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        call.resolve(["version": version, "features": features])
    }

    @objc func haptic(_ call: CAPPluginCall) {
        let kind = call.getString("kind") ?? "light"
        DispatchQueue.main.async {
            switch kind {
            case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
            case "error": UINotificationFeedbackGenerator().notificationOccurred(.error)
            case "selection": UISelectionFeedbackGenerator().selectionChanged()
            case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            call.resolve(["ok": true])
        }
    }

    /// Pastille de l’icône : messages non lus du conseiller.
    @objc func setBadge(_ call: CAPPluginCall) {
        let count = max(0, min(999, call.getInt("count") ?? 0))
        DispatchQueue.main.async {
            if #available(iOS 16.0, *) {
                UNUserNotificationCenter.current().setBadgeCount(count) { _ in
                    call.resolve(["ok": true])
                }
            } else {
                UIApplication.shared.applicationIconBadgeNumber = count
                call.resolve(["ok": true])
            }
        }
    }

    /// Scanner de documents de l’iPhone (VisionKit) : cadrage, redressement, JPEG.
    @objc func scanDocument(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard VNDocumentCameraViewController.isSupported, let presenter = self.bridge?.viewController else {
                call.resolve(["unavailable": true])
                return
            }
            let scanner = DocumentScanner { [weak self] result in
                self?.scanner = nil
                call.resolve(result)
            }
            self.scanner = scanner
            scanner.present(from: presenter)
        }
    }

    /// Raccourci de l’icône ou rappel touché pendant que l’app était fermée.
    @objc func consumeLaunchPath(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let path = NativeRoute.consume() {
                call.resolve(["path": path])
            } else {
                call.resolve([:])
            }
        }
    }

    private let keychainService = "fr.travelba.client"
    private let unlockAccount = "device-unlock"
    private let vaultAccount = "offline-key"

    @objc func armLiveActivities(_ call: CAPPluginCall) {
        WidgetBridge.arm { [weak self] event in
            self?.notifyListeners("liveActivityToken", data: event)
        }
        call.resolve(["ok": true])
    }

    @objc func syncWidgets(_ call: CAPPluginCall) {
        guard let json = call.getString("snapshot") else {
            call.reject("Résumé indisponible.")
            return
        }
        let ok = WidgetBridge.sync(json: json) { [weak self] event in
            self?.notifyListeners("liveActivityToken", data: event)
        }
        if ok {
            call.resolve(["ok": true])
        } else {
            call.reject("Résumé illisible.")
        }
    }

    @objc func addCalendarEvents(_ call: CAPPluginCall) {
        CalendarBridge.shared.add(events: eventRows(call), call: call, presenter: bridge?.viewController)
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.resolve(["ok": false])
                return
            }
            UIApplication.shared.open(url, options: [:]) { ok in
                call.resolve(["ok": ok])
            }
        }
    }

    @objc func canUnlock(_ call: CAPPluginCall) {
        let context = LAContext()
        var error: NSError?
        let available = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        call.resolve(["available": available])
    }

    @objc func unlock(_ call: CAPPluginCall) {
        let context = LAContext()
        context.localizedFallbackTitle = ""
        context.evaluatePolicy(
            .deviceOwnerAuthenticationWithBiometrics,
            localizedReason: "Déverrouillez TBA pour retrouver votre séjour."
        ) { success, _ in
            call.resolve(["ok": success])
        }
    }

    @objc func saveUnlock(_ call: CAPPluginCall) {
        let token = call.getString("token") ?? ""
        guard token.range(of: "^tu_[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else {
            call.resolve(["ok": false])
            return
        }
        DispatchQueue.main.async {
            call.resolve(["ok": self.writeSecret(account: self.unlockAccount, value: token, biometric: true)])
        }
    }

    @objc func readUnlock(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let token = self.readSecret(account: self.unlockAccount), token.hasPrefix("tu_") {
                call.resolve(["ok": true, "token": token])
            } else {
                call.resolve(["ok": false])
            }
        }
    }

    @objc func clearUnlock(_ call: CAPPluginCall) {
        deleteSecret(account: unlockAccount)
        call.resolve(["ok": true])
    }

    @objc func saveVaultKey(_ call: CAPPluginCall) {
        let key = call.getString("key") ?? ""
        guard key.count >= 16, key.count < 200 else {
            call.resolve(["ok": false])
            return
        }
        call.resolve(["ok": writeSecret(account: vaultAccount, value: key, biometric: false)])
    }

    @objc func readVaultKey(_ call: CAPPluginCall) {
        if let key = readSecret(account: vaultAccount) {
            call.resolve(["key": key])
        } else {
            call.resolve([:])
        }
    }

    @objc func clearVaultKey(_ call: CAPPluginCall) {
        deleteSecret(account: vaultAccount)
        call.resolve(["ok": true])
    }

    private func accessControl(biometric: Bool) -> SecAccessControl? {
        var error: Unmanaged<CFError>?
        let flags: SecAccessControlCreateFlags = biometric ? .biometryCurrentSet : []
        return SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, flags, &error)
    }

    private func writeSecret(account: String, value: String, biometric: Bool) -> Bool {
        deleteSecret(account: account)
        guard let control = accessControl(biometric: biometric), let data = value.data(using: .utf8) else { return false }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
            kSecAttrAccessControl as String: control,
        ]
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
    }

    private func readSecret(account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func deleteSecret(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }

    private func eventRows(_ call: CAPPluginCall) -> [[String: Any]] {
        let raw = call.options["events"]
        if let rows = raw as? [[String: Any]] { return rows }
        guard let rows = raw as? [NSDictionary] else { return [] }
        return rows.map { dict in
            var row: [String: Any] = [:]
            for (key, value) in dict {
                if let key = key as? String { row[key] = value }
            }
            return row
        }
    }

    @objc override public func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url, let host = url.host?.lowercased() else { return nil }
        guard host == "travelba.fr" || host == "www.travelba.fr" else { return nil }
        if navigationAction.targetFrame?.isMainFrame != false, url.path.lowercased().hasSuffix(".ics") {
            CalendarBridge.shared.add(url: url, presenter: bridge?.viewController, webView: bridge?.webView)
            return true
        }
        let path = url.path
        let blocked = path == "/admin" || path.hasPrefix("/admin/")
            || path == "/api/admin" || path.hasPrefix("/api/admin/")
            || path == "/api/mcp" || path.hasPrefix("/api/mcp/")
        guard blocked else { return nil }
        DispatchQueue.main.async { [weak self] in
            guard let webView = self?.bridge?.webView,
                  let fallback = URL(string: "https://travelba.fr/connexion?error=application") else { return }
            webView.load(URLRequest(url: fallback))
        }
        return true
    }
}

/// Présente VNDocumentCameraViewController et rend la première page en JPEG (base64).
final class DocumentScanner: NSObject, VNDocumentCameraViewControllerDelegate {
    private let done: ([String: Any]) -> Void
    private var finished = false

    init(done: @escaping ([String: Any]) -> Void) {
        self.done = done
    }

    func present(from presenter: UIViewController) {
        let controller = VNDocumentCameraViewController()
        controller.delegate = self
        controller.modalPresentationStyle = .fullScreen
        presenter.present(controller, animated: true)
    }

    private func finish(_ controller: VNDocumentCameraViewController, _ result: [String: Any]) {
        guard !finished else { return }
        finished = true
        controller.dismiss(animated: true) { self.done(result) }
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        finish(controller, ["cancelled": true])
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
        finish(controller, ["unavailable": true])
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
        guard scan.pageCount > 0 else {
            finish(controller, ["cancelled": true])
            return
        }
        let image = Self.resized(scan.imageOfPage(at: 0), maxSide: 2000)
        guard let data = image.jpegData(compressionQuality: 0.85) else {
            finish(controller, ["unavailable": true])
            return
        }
        finish(controller, ["pages": [["base64": data.base64EncodedString(), "mime": "image/jpeg"]]])
    }

    private static func resized(_ image: UIImage, maxSide: CGFloat) -> UIImage {
        let side = max(image.size.width, image.size.height)
        guard side > maxSide else { return image }
        let scale = maxSide / side
        let size = CGSize(width: floor(image.size.width * scale), height: floor(image.size.height * scale))
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }
}
