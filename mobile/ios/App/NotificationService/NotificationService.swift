import UIKit
import UserNotifications

/// Ajoute la photo de la destination (clé "image" de la charge APNs, mutable-content = 1).
/// Hôtes acceptés : ceux de lib/crm/push-payload.ts. En cas d’échec, la notification part sans image.
final class NotificationService: UNNotificationServiceExtension {
    private static let hosts: Set<String> = ["travelba.fr", "www.travelba.fr", "images.unsplash.com"]
    private static let maxBytes = 8 * 1024 * 1024

    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttempt: UNMutableNotificationContent?
    private var task: URLSessionDownloadTask?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        bestAttempt = content
        guard let raw = request.content.userInfo["image"] as? String,
              let url = URL(string: raw),
              url.scheme == "https",
              let host = url.host?.lowercased(),
              Self.hosts.contains(host) else {
            deliver()
            return
        }
        let session = URLSession(configuration: .ephemeral)
        task = session.downloadTask(with: url) { [weak self] location, response, _ in
            guard let self else { return }
            defer { self.deliver() }
            guard let location,
                  let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let data = try? Data(contentsOf: location), data.count <= Self.maxBytes,
                  let attachment = Self.attachment(from: data) else { return }
            self.bestAttempt?.attachments = [attachment]
        }
        task?.resume()
    }

    override func serviceExtensionTimeWillExpire() {
        task?.cancel()
        deliver()
    }

    private func deliver() {
        guard let handler = contentHandler else { return }
        contentHandler = nil
        handler(bestAttempt ?? UNMutableNotificationContent())
    }

    /// WebP ou PNG relus par UIKit, réécrits en JPEG (format accepté par les pièces jointes).
    private static func attachment(from data: Data) -> UNNotificationAttachment? {
        guard let image = UIImage(data: data) else { return nil }
        let side = max(image.size.width, image.size.height)
        let scale = side > 1200 ? 1200 / side : 1
        let size = CGSize(width: floor(image.size.width * scale), height: floor(image.size.height * scale))
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        guard let jpeg = resized.jpegData(compressionQuality: 0.85) else { return nil }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appendingPathComponent("destination.jpg")
            try jpeg.write(to: file)
            return try UNNotificationAttachment(identifier: "destination", url: file, options: nil)
        } catch {
            return nil
        }
    }
}
