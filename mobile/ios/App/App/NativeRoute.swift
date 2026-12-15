import UIKit
import WebKit

/// Ouvre un écran du portail depuis un geste natif (raccourci de l’icône, rappel local).
/// Webview déjà sur travelba.fr : chargement direct. Sinon (démarrage à froid, écran local),
/// le chemin attend consumeLaunchPath, lu par mobile/www/shell.js.
enum NativeRoute {
    private static let pendingKey = "tba.pending-launch-path"
    private static let pendingAtKey = "tba.pending-launch-at"
    static weak var webView: WKWebView?

    static func isPortalPath(_ path: String) -> Bool {
        guard path.count <= 300, path.hasPrefix("/mon-compte"), !path.hasPrefix("//"),
              !path.contains(".."), !path.contains("\\") else { return false }
        let base = path.split(separator: "?", maxSplits: 1).first.map(String.init) ?? path
        return base == "/mon-compte" || base.hasPrefix("/mon-compte/")
    }

    static func open(_ path: String) {
        guard isPortalPath(path) else { return }
        DispatchQueue.main.async {
            if let webView = NativeRoute.webView,
               let host = webView.url?.host?.lowercased(),
               host == "travelba.fr" || host == "www.travelba.fr",
               let url = URL(string: "https://travelba.fr" + path) {
                webView.load(URLRequest(url: url))
                return
            }
            let defaults = UserDefaults.standard
            defaults.set(path, forKey: NativeRoute.pendingKey)
            defaults.set(Date().timeIntervalSince1970, forKey: NativeRoute.pendingAtKey)
        }
    }

    /// Chemin en attente depuis moins de deux minutes, effacé à la lecture.
    static func consume() -> String? {
        let defaults = UserDefaults.standard
        let path = defaults.string(forKey: pendingKey)
        let at = defaults.double(forKey: pendingAtKey)
        defaults.removeObject(forKey: pendingKey)
        defaults.removeObject(forKey: pendingAtKey)
        guard let path, isPortalPath(path), Date().timeIntervalSince1970 - at < 120 else { return nil }
        return path
    }
}

/// Raccourcis de l’icône (appui long) : déclarés dans Info.plist.
enum QuickActions {
    static let nextTrip = "fr.travelba.client.next-trip"
    static let advisor = "fr.travelba.client.advisor"

    @discardableResult
    static func handle(_ item: UIApplicationShortcutItem) -> Bool {
        switch item.type {
        case nextTrip:
            let href = WidgetFile.load()?.trip?.href ?? ""
            NativeRoute.open(NativeRoute.isPortalPath(href) ? href : "/mon-compte")
            return true
        case advisor:
            NativeRoute.open("/mon-compte/messages")
            return true
        default:
            return false
        }
    }
}
