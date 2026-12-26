import ExpoModulesCore
import UIKit

/// Recognizes every touch that lands past the screen edge, so a gesture that waits for this one to
/// fail only starts at the edge. It takes nothing from any other gesture.
private final class PastEdgeRecognizer: UIGestureRecognizer {
  /// FORK_INBOX_SWIPE_EDGE, where the page's own swipe starts.
  private static let edge: CGFloat = 24

  override init(target: Any?, action: Selector?) {
    super.init(target: target, action: action)
    cancelsTouchesInView = false
    delaysTouchesEnded = false
  }

  override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
  override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    guard state == .possible, let touch = touches.first else { return }
    state = touch.location(in: view).x < Self.edge ? .failed : .began
  }
  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { finish(event) }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { finish(event) }

  private func finish(_ event: UIEvent) {
    let down = event.allTouches?.contains { $0.phase != .ended && $0.phase != .cancelled } ?? false
    if !down, state == .began || state == .changed { state = .ended }
  }
}

/// Fork: while this is in a window, the back swipe that iOS 26 starts anywhere in the content starts
/// only at the screen edge, so the page can use a sideways swipe itself.
final class T3ContentBackSwipeOffView: ExpoView {
  private let pastEdge = PastEdgeRecognizer(target: nil, action: nil)

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard #available(iOS 26.0, *) else { return }
    pastEdge.view?.removeGestureRecognizer(pastEdge)
    guard window != nil else { return }
    var responder = next
    while let current = responder, !(current is UINavigationController) { responder = current.next }
    guard let navigation = responder as? UINavigationController,
      let back = navigation.interactiveContentPopGestureRecognizer
    else { return }
    navigation.view.addGestureRecognizer(pastEdge)
    back.require(toFail: pastEdge)
  }
}
