import ExpoModulesCore
import UIKit

public final class QuizShareModule: Module {
  public func definition() -> ModuleDefinition {
    Name("QuizShare")

    AsyncFunction("share") { (base64: String, message: String, title: String, promise: Promise) in
      guard let data = Data(base64Encoded: base64), let image = UIImage(data: data),
            let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_QUIZ_SHARE", "Could not present the quiz card")
        return
      }
      let sheet = QuizShareItem(image: image, message: message, title: title).controller()
      SceneGeometry.anchorPopover(of: sheet, to: presenter.view)
      sheet.completionWithItemsHandler = { _, _, _, _ in promise.resolve() }
      presenter.present(sheet, animated: true)
    }.runOnQueue(.main)
  }
}
