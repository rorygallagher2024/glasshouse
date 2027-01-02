// encode.swift: one still NV12 picture as a short H.264 video with its levels kept (draw.py says how to run it). macOS only.
import AVFoundation
import VideoToolbox
let a = CommandLine.arguments, w = Int(a[3])!, h = Int(a[4])!, n = Int(a[5])!, fps = Int32(a[6])!
let raw = try! Data(contentsOf: URL(fileURLWithPath: a[1]))
let out = URL(fileURLWithPath: a[2]); try? FileManager.default.removeItem(at: out)
let wr = try! AVAssetWriter(outputURL: out, fileType: .mp4)
wr.shouldOptimizeForNetworkUse = true
let set: [String: Any] = [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
  AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
  AVVideoCompressionPropertiesKey: [AVVideoProfileLevelKey: AVVideoProfileLevelH264MainAutoLevel, AVVideoQualityKey: Double(a.count>7 ? a[7] : "0.95")!, AVVideoAllowFrameReorderingKey: false, AVVideoMaxKeyFrameIntervalKey: a.count>8 ? Int(a[8])! : 30, AVVideoExpectedSourceFrameRateKey: fps]]
let inp = AVAssetWriterInput(mediaType: .video, outputSettings: set)
inp.expectsMediaDataInRealTime = false
let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: inp, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
wr.add(inp); guard wr.startWriting() else { print(wr.error!); exit(1) }
wr.startSession(atSourceTime: .zero)
var pb: CVPixelBuffer?; CVPixelBufferPoolCreatePixelBuffer(nil, ad.pixelBufferPool!, &pb); let b = pb!
CVPixelBufferLockBaseAddress(b, [])
raw.withUnsafeBytes { p in
  for (pl, off, rows) in [(0, 0, h), (1, w*h, h/2)] {
    let d = CVPixelBufferGetBaseAddressOfPlane(b, pl)!, s = CVPixelBufferGetBytesPerRowOfPlane(b, pl)
    for y in 0..<rows { memcpy(d + y*s, p.baseAddress! + off + y*w, w) }
  }
}
CVPixelBufferUnlockBaseAddress(b, [])
CVBufferSetAttachment(b, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2, .shouldPropagate)
CVBufferSetAttachment(b, kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_709_2, .shouldPropagate)
CVBufferSetAttachment(b, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2, .shouldPropagate)
for i in 0..<n { while !inp.isReadyForMoreMediaData { usleep(1000) }; ad.append(b, withPresentationTime: CMTime(value: Int64(i), timescale: fps)) }
inp.markAsFinished(); wr.endSession(atSourceTime: CMTime(value: Int64(n), timescale: fps))
let sem = DispatchSemaphore(value: 0); wr.finishWriting { sem.signal() }; sem.wait()
print(wr.status == .completed ? "ok" : String(describing: wr.error))
