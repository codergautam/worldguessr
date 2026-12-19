import LinkPresentation
import UIKit

final class QuizShareItem: NSObject, UIActivityItemSource {
  private let image: UIImage
  private let message: String
  private let title: String

  init(image: UIImage, message: String, title: String) {
    self.image = image
    self.message = message
    self.title = title
  }

  func controller() -> UIActivityViewController {
    UIActivityViewController(activityItems: [self, message], applicationActivities: nil)
  }

  func activityViewControllerPlaceholderItem(_ controller: UIActivityViewController) -> Any {
    image
  }

  func activityViewController(_ controller: UIActivityViewController, itemForActivityType type: UIActivity.ActivityType?) -> Any? {
    image
  }

  func activityViewControllerLinkMetadata(_ controller: UIActivityViewController) -> LPLinkMetadata? {
    // QuizResults sends the localized challenge followed by the quiz URL.
    let metadata = LPLinkMetadata()
    metadata.title = title
    metadata.originalURL = message.components(separatedBy: "\n").last.flatMap { URL(string: $0) }
    metadata.url = metadata.originalURL
    // The sheet crops wide images to a square, cutting off the score.
    // Fit the complete card in the preview and send the original above.
    let size = CGSize(width: 96, height: 96)
    let thumbnail = UIGraphicsImageRenderer(size: size).image { context in
      UIColor(red: 12/255, green: 41/255, blue: 27/255, alpha: 1).setFill()
      context.fill(CGRect(origin: .zero, size: size))
      let height = size.width * image.size.height / image.size.width
      image.draw(in: CGRect(x: 0, y: (size.height - height) / 2, width: size.width, height: height))
    }
    metadata.imageProvider = NSItemProvider(object: thumbnail)
    return metadata
  }
}
