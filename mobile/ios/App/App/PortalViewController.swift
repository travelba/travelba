import Capacitor
import UIKit

class PortalViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(PortalPlugin())
        guard let webView = webView else { return }
        NativeRoute.webView = webView
        // Glisser depuis le bord gauche : écran précédent, comme une vue native.
        webView.allowsBackForwardNavigationGestures = true
        // Tirer vers le bas pour actualiser.
        let refresh = UIRefreshControl()
        refresh.tintColor = UIColor(red: 0.773, green: 0.659, blue: 0.502, alpha: 1)
        refresh.addTarget(self, action: #selector(pullToRefresh(_:)), for: .valueChanged)
        webView.scrollView.bounces = true
        webView.scrollView.alwaysBounceVertical = true
        webView.scrollView.refreshControl = refresh
    }

    @objc private func pullToRefresh(_ control: UIRefreshControl) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        guard let webView = webView, let host = webView.url?.host?.lowercased(),
              host == "travelba.fr" || host == "www.travelba.fr" else {
            control.endRefreshing()
            return
        }
        webView.reload()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) {
            control.endRefreshing()
        }
    }
}
