import ExpoModulesCore
import PDFKit
import UIKit
import Vision

/// On-device OCR with Apple Vision. Nothing leaves the device.
public class MoniOcrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MoniOcr")

    AsyncFunction("recognize") { (uri: String, promise: Promise) in
      guard let url = URL(string: uri),
            let data = try? Data(contentsOf: url),
            let image = UIImage(data: data),
            let cgImage = image.cgImage else {
        promise.reject("E_IMAGE", "Cannot read image at \(uri)")
        return
      }
      let started = DispatchTime.now()
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          // Dimensions after applying the EXIF orientation (what the user sees).
          let width = Double(image.size.width * image.scale)
          let height = Double(image.size.height * image.scale)
          let lines = try MoniOcrModule.read(
            cgImage, orientation: CGImagePropertyOrientation(image.imageOrientation),
            width: width, height: height, offsetY: 0
          )
          promise.resolve([
            "lines": lines, "width": width, "height": height, "engineMs": MoniOcrModule.elapsed(since: started),
          ])
        } catch {
          promise.reject("E_OCR", error.localizedDescription)
        }
      }
    }

    // Renders the first `maxPages` pages (2x, white background) and reads them one after the other.
    // Lines of page n are shifted below page n-1, as if the pages were one long receipt.
    AsyncFunction("recognizePdf") { (uri: String, maxPages: Int, promise: Promise) in
      guard let url = URL(string: uri), let document = PDFDocument(url: url) else {
        promise.reject("E_PDF", "Cannot read PDF at \(uri)")
        return
      }
      let started = DispatchTime.now()
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          var lines: [[String: Any]] = []
          var width = 0.0
          var height = 0.0
          for index in 0..<min(document.pageCount, maxPages) {
            guard let page = document.page(at: index) else { continue }
            let bounds = page.bounds(for: .mediaBox)
            let size = CGSize(width: bounds.width * 2, height: bounds.height * 2)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let rendered = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
              UIColor.white.setFill()
              ctx.fill(CGRect(origin: .zero, size: size))
              ctx.cgContext.translateBy(x: 0, y: size.height)
              ctx.cgContext.scaleBy(x: 2, y: -2)
              page.draw(with: .mediaBox, to: ctx.cgContext)
            }
            guard let cgImage = rendered.cgImage else { continue }
            lines += try MoniOcrModule.read(
              cgImage, orientation: .up, width: Double(size.width), height: Double(size.height), offsetY: height
            )
            width = max(width, Double(size.width))
            height += Double(size.height)
          }
          promise.resolve([
            "lines": lines, "width": width, "height": height, "engineMs": MoniOcrModule.elapsed(since: started),
          ])
        } catch {
          promise.reject("E_PDF", error.localizedDescription)
        }
      }
    }
  }

  private static func elapsed(since started: DispatchTime) -> Double {
    Double(DispatchTime.now().uptimeNanoseconds - started.uptimeNanoseconds) / 1_000_000
  }

  /// Synchronous Vision text recognition; boxes converted to top-left pixels, shifted by `offsetY`.
  private static func read(
    _ cgImage: CGImage, orientation: CGImagePropertyOrientation, width: Double, height: Double, offsetY: Double
  ) throws -> [[String: Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["fr-FR", "en-US"]
    request.usesLanguageCorrection = true
    // Default is 1/32 of the image height: on a long receipt or an A4 page, most of the print is
    // smaller than that and would be skipped. Keep anything at least ~8 px tall.
    request.minimumTextHeight = Float(min(1.0 / 32.0, max(8.0 / height, 0.002)))
    try VNImageRequestHandler(cgImage: cgImage, orientation: orientation, options: [:]).perform([request])
    let observations = request.results ?? []
    return observations.compactMap { obs in
      guard let candidate = obs.topCandidates(1).first else { return nil }
      // Vision boxes are normalized with a bottom-left origin: convert to top-left pixels.
      let b = obs.boundingBox
      return [
        "text": candidate.string,
        "box": [b.minX * width, (1 - b.maxY) * height + offsetY, b.width * width, b.height * height],
        "confidence": Double(candidate.confidence),
      ]
    }
  }
}

private extension CGImagePropertyOrientation {
  init(_ orientation: UIImage.Orientation) {
    switch orientation {
    case .up: self = .up
    case .upMirrored: self = .upMirrored
    case .down: self = .down
    case .downMirrored: self = .downMirrored
    case .left: self = .left
    case .leftMirrored: self = .leftMirrored
    case .right: self = .right
    case .rightMirrored: self = .rightMirrored
    @unknown default: self = .up
    }
  }
}
