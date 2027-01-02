// encode-hdr.swift: one still P010 picture as a short HDR10 video with its levels kept (draw-hdr.py says how to run it). macOS only.
import AVFoundation
import VideoToolbox
let a = CommandLine.arguments, w = Int(a[3])!, h = Int(a[4])!, n = Int(a[5])!, fps = Int32(a[6])!, nits = UInt32(a[9])!
let raw = try! Data(contentsOf: URL(fileURLWithPath: a[1]))
let out = URL(fileURLWithPath: a[2]); try? FileManager.default.removeItem(at: out)
let wr = try! AVAssetWriter(outputURL: out, fileType: .mp4); wr.shouldOptimizeForNetworkUse = true
func be(_ v: [UInt16]) -> Data { var d = Data(); for x in v { d.append(UInt8(x >> 8)); d.append(UInt8(x & 255)) }; return d }
func be32(_ v: UInt32) -> Data { Data([UInt8(v >> 24), UInt8(v >> 16 & 255), UInt8(v >> 8 & 255), UInt8(v & 255)]) }
// BT.2020 primaries as G, B, R and D65, then the brightest and darkest levels.
let mdcv = be([8500, 39850, 6550, 2300, 35400, 14600, 15635, 16450]) + be32(nits * 10000) + be32(1)
let clli = be([UInt16(nits), UInt16(nits)])
let set: [String: Any] = [AVVideoCodecKey: AVVideoCodecType.hevc, AVVideoWidthKey: w, AVVideoHeightKey: h,
  AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_2020, AVVideoTransferFunctionKey: AVVideoTransferFunction_SMPTE_ST_2084_PQ, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_2020],
  AVVideoCompressionPropertiesKey: [AVVideoProfileLevelKey: kVTProfileLevel_HEVC_Main10_AutoLevel as String, AVVideoQualityKey: Double(a[7])!, AVVideoAllowFrameReorderingKey: false, AVVideoMaxKeyFrameIntervalKey: Int(a[8])!, AVVideoExpectedSourceFrameRateKey: fps,
    kVTCompressionPropertyKey_MasteringDisplayColorVolume as String: mdcv, kVTCompressionPropertyKey_ContentLightLevelInfo as String: clli, kVTCompressionPropertyKey_HDRMetadataInsertionMode as String: kVTHDRMetadataInsertionMode_Auto as String]]
let inp = AVAssetWriterInput(mediaType: .video, outputSettings: set); inp.expectsMediaDataInRealTime = false
let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: inp, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
wr.add(inp); guard wr.startWriting() else { print(wr.error!); exit(1) }
wr.startSession(atSourceTime: .zero)
var pb: CVPixelBuffer?; CVPixelBufferPoolCreatePixelBuffer(nil, ad.pixelBufferPool!, &pb); let b = pb!
CVPixelBufferLockBaseAddress(b, [])
raw.withUnsafeBytes { p in for (pl, off, rows) in [(0, 0, h), (1, w*h*2, h/2)] {
  let d = CVPixelBufferGetBaseAddressOfPlane(b, pl)!, s = CVPixelBufferGetBytesPerRowOfPlane(b, pl)
  for y in 0..<rows { memcpy(d + y*s, p.baseAddress! + off + y*w*2, w*2) } } }
CVPixelBufferUnlockBaseAddress(b, [])
CVBufferSetAttachment(b, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_2020, .shouldPropagate)
CVBufferSetAttachment(b, kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_SMPTE_ST_2084_PQ, .shouldPropagate)
CVBufferSetAttachment(b, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_2020, .shouldPropagate)
CVBufferSetAttachment(b, kCVImageBufferMasteringDisplayColorVolumeKey, mdcv as CFData, .shouldPropagate)
CVBufferSetAttachment(b, kCVImageBufferContentLightLevelInfoKey, clli as CFData, .shouldPropagate)
for i in 0..<n { while !inp.isReadyForMoreMediaData { usleep(1000) }; ad.append(b, withPresentationTime: CMTime(value: Int64(i), timescale: fps)) }
inp.markAsFinished(); wr.endSession(atSourceTime: CMTime(value: Int64(n), timescale: fps))
let sem = DispatchSemaphore(value: 0); wr.finishWriting { sem.signal() }; sem.wait()
print(a[2], wr.status == .completed ? "ok" : String(describing: wr.error))
