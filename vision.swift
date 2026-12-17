import Foundation
import Vision
import ImageIO

// Keep every image on this Mac. Only recognized text and row coordinates go back to Node.
struct Box: Encodable {
    let text: String
    let x, y, height: CGFloat
    let confidence: Float
}

func scan(_ file: String) throws -> [Box] {
    let url = URL(fileURLWithPath: file)
    guard let image = CGImageSourceCreateWithURL(url as CFURL, nil),
          let pixels = CGImageSourceCreateImageAtIndex(image, 0, nil) else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let props = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any]
    let raw = props?[kCGImagePropertyOrientation] as? UInt32 ?? 1
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false
    let handler = VNImageRequestHandler(cgImage: pixels, orientation: CGImagePropertyOrientation(rawValue: raw) ?? .up)
    try handler.perform([request])
    return (request.results ?? []).compactMap { observation in
        guard let top = observation.topCandidates(1).first else { return nil }
        let b = observation.boundingBox
        return Box(text: top.string, x: b.minX, y: 1 - b.midY, height: b.height, confidence: top.confidence)
    }
}

do {
    for file in CommandLine.arguments.dropFirst() {
        let data = try autoreleasepool { try JSONEncoder().encode(scan(file)) }
        print(String(decoding: data, as: UTF8.self))
    }
} catch {
    FileHandle.standardError.write(Data("无法读取截图或执行本地文字识别。\n".utf8))
    exit(1)
}
