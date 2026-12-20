import SwiftUI
import PhotosUI
import AVFoundation
import AVKit
import UniformTypeIdentifiers
import ImageIO
import CoreGraphics
import MealCore
import MealAPI
#if os(iOS)
import UIKit
#elseif os(AppKit)
import AppKit
#endif

public enum SocialMediaPreviewError: Error, LocalizedError, Sendable, Hashable {
    case missingVideoKeyframes, previewPayloadTooLarge
    public var errorDescription: String? {
        switch self {
        case .missingVideoKeyframes: "Could not extract a moderation preview frame from this video. Try another clip."
        case .previewPayloadTooLarge: "Post preview exceeded the server upload size limit. Try a smaller caption or video."
        }
    }
}

public enum SocialMediaPreviewSizer: Sendable {
    public static let maxPreviewDimension: CGFloat = 768
    public static let defaultJPEGQuality: CGFloat = 0.72
    public static let maxSingleFrameBase64Length = 1_500_000
    public static let serverSingleFrameLimit = 1_800_000
    public static let maxTotalFrameBase64Length = 1_600_000
    public static let maxPostPayloadBytesWithFrames = 1_900_000
    public static let maxPostPayloadBytesNoFrames = 500_000
    public static func base64Length(forByteCount bytes: Int) -> Int { ((bytes + 2) / 3) * 4 }
    public static func boundedPreviewJPEG(from rawData: Data, maxDimension: CGFloat = maxPreviewDimension,
                                          quality: CGFloat = defaultJPEGQuality) -> Data? {
        guard let src = CGImageSourceCreateWithData(rawData as CFData, nil) else { return nil }
        return makeJPEG(maxDimension, quality) { dim, q in
            let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: dim,
                                         kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceShouldCacheImmediately: false]
            return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary).flatMap { encodeJPEG($0, q) }
        }
    }
    public static func boundedPreviewJPEG(from cgImage: CGImage, maxDimension: CGFloat = maxPreviewDimension,
                                          quality: CGFloat = defaultJPEGQuality) -> Data? {
        makeJPEG(maxDimension, quality) { encodeJPEG(downscale(cgImage, $0), $1) }
    }
    private static func makeJPEG(_ maxDim: CGFloat, _ q0: CGFloat, _ render: (Int, CGFloat) -> Data?) -> Data? {
        for (d, q) in [(maxDim, q0), (maxDim, 0.52), (min(maxDim, 512), 0.50), (min(maxDim, 384), 0.42)] {
            if let data = render(max(64, Int(d.rounded())), q), base64Length(forByteCount: data.count) < maxSingleFrameBase64Length {
                return data
            }
        }
        return nil
    }
    public static func validatedPreviewFrames( kind: SocialMediaType, previewData: Data?, caption: String, tribe: JadasTribe,
        city: String?, tags: [String], recipe: SocialRecipeSummary?, mealCostCents: Int?) throws -> [String]? {
        func size(_ frames: [String]?) -> Int {
            let probe = SocialPostCreateDTO( kind: kind, caption: caption, mediaPath: String(repeating: "a", count: 120),
                posterPath: (kind == .video && frames != nil) ? String(repeating: "b", count: 120) : nil,
                mimeType: kind == .video ? "video/mp4" : "image/jpeg", durationSec: kind == .video ? 60 : nil,
                previewFramesBase64: frames, tribe: tribe, city: city, tags: tags,
                recipePayload: recipe, mealCostCents: mealCostCents)
            return (try? JSONEncoder().encode(probe).count) ?? Int.max
        }
        if let previewData {
            let bounded = base64Length(forByteCount: previewData.count) < maxSingleFrameBase64Length
                ? previewData : boundedPreviewJPEG(from: previewData)
            if let b64 = bounded?.base64EncodedString(), b64.count < maxSingleFrameBase64Length,
               b64.count < serverSingleFrameLimit, b64.count <= maxTotalFrameBase64Length,
               size([b64]) <= maxPostPayloadBytesWithFrames { return [b64] }
        }
        if kind == .video { throw previewData == nil ? SocialMediaPreviewError.missingVideoKeyframes : .previewPayloadTooLarge }
        guard size(nil) <= maxPostPayloadBytesNoFrames else { throw SocialMediaPreviewError.previewPayloadTooLarge }
        return nil
    }
    private static func downscale(_ img: CGImage, _ maxDim: Int) -> CGImage {
        let w = img.width, h = img.height, longest = max(w, h)
        guard w > 0, h > 0, longest > maxDim else { return img }
        let s = Double(maxDim) / Double(longest), tw = max(1, Int((Double(w) * s).rounded())), th = max(1, Int((Double(h) * s).rounded()))
        let cs = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(data: nil, width: tw, height: th, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return img }
        ctx.interpolationQuality = .high; ctx.draw(img, in: CGRect(x: 0, y: 0, width: tw, height: th))
        return ctx.makeImage() ?? img
    }
    private static func encodeJPEG(_ img: CGImage, _ q: CGFloat) -> Data? {
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: q] as CFDictionary)
        return CGImageDestinationFinalize(dest) ? out as Data : nil
    }
}

public struct SocialComposerView: View {
    private struct Draft {
        var mediaType: SocialMediaType = .photo
        var mediaData: Data?; var mediaContentType = "image/jpeg"
        var mediaDurationSec: Double?; var previewThumb: Data?; var videoURL: URL?
        var caption = ""; var tribe: JadasTribe = .sweet; var city = ""; var tags = ""; var cost = ""
        var includeRecipe = false; var recipeTitle = ""; var recipeKcal = ""; var ingredients = ""; var steps = ""
    }
    @Bindable var model: CompanionModel
    private let onPublished: (SocialPost) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var pickedItem: PhotosPickerItem?
    @State private var d = Draft()
    @State private var isPublishing = false
    @State private var errorMessage: String?
    #if os(iOS)
    @State private var showCameraSheet = false
    @State private var cameraVideoMode = false
    #endif
    public init(model: CompanionModel, onPublished: @escaping (SocialPost) -> Void) {
        self.model = model; self.onPublished = onPublished
    }
    public var body: some View {
        Form {
            mediaSection
            Section("Post Details") {
                TextField("Caption (what did you make?)", text: $d.caption, axis: .vertical).lineLimit(2...5)
                Picker("Tribe", selection: $d.tribe) {
                    ForEach(JadasTribe.allCases) { Text($0.badgeLabel).tag($0) }
                }.pickerStyle(.segmented)
                TextField("City (optional, e.g. LA)", text: $d.city)
                TextField("Tags (comma separated)", text: $d.tags)
                TextField("Meal cost USD (optional, e.g. 6.50)", text: $d.cost).decimalKeyboard()
            }
            Section("Recipe (optional)") {
                Toggle("Attach recipe details", isOn: $d.includeRecipe)
                if d.includeRecipe {
                    TextField("Recipe title", text: $d.recipeTitle)
                    TextField("Calories (optional)", text: $d.recipeKcal).decimalKeyboard()
                    TextField("Ingredients (one per line)", text: $d.ingredients, axis: .vertical).lineLimit(2...6)
                    TextField("Steps (one per line)", text: $d.steps, axis: .vertical).lineLimit(2...6)
                }
            }
            if let errorMessage { Section { StatusBanner(errorMessage, tone: .error) } }
            Section {
                Button { Task { await publish() } } label: {
                    BusyLabel(busy: isPublishing, title: isPublishing ? "Uploading & Publishing…" : "Post to JADOS")
                }.buttonStyle(PillButtonStyle()).disabled(isPublishing || d.mediaData == nil || d.caption.trimmed.isEmpty)
            }
        }.harvestNav("New JADOS Post").harvestCloseToolbar("Cancel", dismiss: dismiss)
        .onAppear { if let c = model.socialProfile { d.tribe = c.tribe; if d.city.isEmpty { d.city = c.city ?? "" } } }
        .onChange(of: pickedItem) { _, item in if let item { Task { await loadPickedItem(item) } } }
        #if os(iOS)
        .sheet(isPresented: $showCameraSheet) {
            CameraCapturePicker(videoMode: cameraVideoMode) { res in
                showCameraSheet = false; Task { await handleCamera(res) }
            } onCancel: { showCameraSheet = false }
        }
        #endif
    }
    private var mediaSection: some View {
        let clip = RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
        let hasMedia = d.mediaData != nil
        return Section("Media") {
            if let thumb = d.previewThumb ?? (d.mediaType == .photo ? d.mediaData : nil) {
                previewImage(thumb).frame(maxWidth: .infinity, maxHeight: 220).clipShape(clip)
                    .accessibilityLabel(d.mediaType == .video ? "Selected video preview" : "Selected photo preview")
            } else if let url = d.videoURL {
                VideoPlayer(player: AVPlayer(url: url)).frame(height: 220).clipShape(clip)
            }
            PhotosPicker(selection: $pickedItem, matching: .any(of: [.images, .videos]), photoLibrary: .shared()) {
                Label(hasMedia ? "Replace Photo or Video" : "Choose Photo or Video", systemImage: "photo.on.rectangle.angled")
            }
            #if os(iOS)
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                AdaptiveStack(spacing: HarvestTheme.S.md) {
                    camBtn("Take Photo", "camera", false, "Opens the camera to capture a meal photo")
                    camBtn("Record Video", "video", true, "Opens the camera to record a meal video")
                }
            }
            #endif
        }
    }
    #if os(iOS)
    private func camBtn(_ title: String, _ icon: String, _ video: Bool, _ hint: String) -> some View {
        Button { cameraVideoMode = video; showCameraSheet = true } label: {
            Label(title, systemImage: icon).accessibleTouchTarget()
        }.buttonStyle(.bordered).accessibilityHint(hint)
    }
    private func handleCamera(_ result: CameraCaptureResult) async {
        switch result {
        case .photo(let img): if let data = img.jpegData(compressionQuality: 0.85) { assignPhoto(data) }
        case .video(let url): if let data = try? Data(contentsOf: url) { await assignVideo(data, url, "video/mp4") }
        }
    }
    #endif
    @ViewBuilder private func previewImage(_ data: Data) -> some View {
        #if os(iOS)
        if let img = UIImage(data: data) { Image(uiImage: img).resizable().scaledToFill() }
        #elseif os(macOS)
        if let img = NSImage(data: data) { Image(nsImage: img).resizable().scaledToFill() }
        #endif
    }
    private func loadPickedItem(_ item: PhotosPickerItem) async {
        errorMessage = nil
        let isMovie = item.supportedContentTypes.contains { $0.conforms(to: .movie) || $0.conforms(to: .video) }
        do {
            guard let data = try await item.loadTransferable(type: Data.self) else {
                errorMessage = isMovie ? "Could not load selected video." : "Could not load selected photo."; return
            }
            if isMovie {
                let url = FileManager.default.temporaryDirectory.appending(path: "jadas-picked-\(UUID().uuidString).mov")
                try data.write(to: url, options: [.atomic]); await assignVideo(data, url, "video/quicktime")
            } else { assignPhoto(data) }
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Media upload",
                                                     fallback: "Could not load the selected media. Try another file.")
        }
    }
    private func assignPhoto(_ data: Data) {
        let jpeg = Self.jpegData(data) ?? data
        d.mediaType = .photo; d.mediaData = jpeg; d.mediaContentType = "image/jpeg"; d.mediaDurationSec = nil; d.videoURL = nil
        d.previewThumb = SocialMediaPreviewSizer.boundedPreviewJPEG(from: data)
            ?? SocialMediaPreviewSizer.boundedPreviewJPEG(from: jpeg)
    }
    private func assignVideo(_ data: Data, _ url: URL, _ contentType: String) async {
        d.mediaType = .video; d.mediaData = data; d.mediaContentType = contentType; d.videoURL = url
        let (thumb, dur) = await Self.extractVideoMetadata(url)
        d.previewThumb = thumb; d.mediaDurationSec = dur
    }
    private static func extractVideoMetadata(_ url: URL) async -> (Data?, Double?) {
        let asset = AVURLAsset(url: url), sec = (try? await asset.load(.duration))?.seconds
        let dur = sec.flatMap { ($0.isFinite && $0 > 0) ? min(65.0, ($0 * 10).rounded() / 10) : nil }
        let gen = AVAssetImageGenerator(asset: asset); gen.appliesPreferredTrackTransform = true
        let dim = SocialMediaPreviewSizer.maxPreviewDimension; gen.maximumSize = CGSize(width: dim, height: dim)
        guard let (cg, _) = try? await gen.image(at: .zero) else { return (nil, dur) }
        return (SocialMediaPreviewSizer.boundedPreviewJPEG(from: cg), dur)
    }
    private static func jpegData(_ raw: Data) -> Data? {
        #if os(iOS)
        UIImage(data: raw)?.jpegData(compressionQuality: 0.85)
        #elseif os(macOS)
        NSBitmapImageRep(data: raw)?.representation(using: .jpeg, properties: [.compressionFactor: 0.85])
        #else
        raw
        #endif
    }
    private func uploadSigned(_ api: MealAPIClient, _ data: Data, _ mime: String,
                              dur: Double? = nil, required: Bool = true) async throws -> String? {
        let s = try await api.requestSocialUploadURL(SocialUploadURLRequest(mimeType: mime, byteLength: data.count, durationSec: dur))
        guard let url = URL(string: s.signedUrl) else {
            if required { throw MealAPIError.decoding("Invalid upload URL") } else { return nil }
        }
        try await api.uploadBinaryToSignedURL(data: data, uploadURL: url, contentType: mime, headers: s.headers ?? [:])
        return s.path
    }
    private func publish() async {
        guard let mediaData = d.mediaData else { return }
        isPublishing = true; errorMessage = nil; defer { isPublishing = false }
        do {
            let cap = d.caption.trimmed
            let tags = d.tags.split(whereSeparator: { $0 == "," || $0.isWhitespace })
                .map { String($0).replacingOccurrences(of: "#", with: "") }.filter { !$0.isEmpty }
            let cost = Double(d.cost.trimmed).flatMap { ($0.isFinite && $0 >= 0) ? Int(($0 * 100).rounded()) : nil }
            let lines: (String) -> [String] = { $0.split(separator: "\n").map { String($0).trimmed }.filter { !$0.isEmpty } }
            let recipe = (d.includeRecipe && !d.recipeTitle.trimmed.isEmpty)
                ? SocialRecipeSummary(title: d.recipeTitle.trimmed, kcal: Double(d.recipeKcal.trimmed),
                                      ingredients: lines(d.ingredients).map { SocialRecipeIngredient(name: $0) },
                                      steps: lines(d.steps)) : nil
            let frames = try SocialMediaPreviewSizer.validatedPreviewFrames(
                kind: d.mediaType, previewData: d.previewThumb, caption: cap,
                tribe: d.tribe, city: d.city, tags: tags, recipe: recipe, mealCostCents: cost)
            let api = try model.apiClient()
            let path = try await uploadSigned(api, mediaData, d.mediaContentType, dur: d.mediaDurationSec) ?? ""
            let poster = (d.mediaType == .video && d.previewThumb != nil)
                ? try await uploadSigned(api, d.previewThumb!, "image/jpeg", required: false) : nil
            onPublished(try await api.createSocialPost(SocialPostCreateDTO(
                kind: d.mediaType, caption: cap, mediaPath: path, posterPath: poster,
                mimeType: d.mediaContentType, durationSec: d.mediaDurationSec, previewFramesBase64: frames,
                tribe: d.tribe, city: d.city, tags: tags, recipePayload: recipe, mealCostCents: cost)))
        } catch {
            errorMessage = model.formatAPIError(error, subject: "Community", fallback: "Couldn't publish your post. Try again.")
        }
    }
}

#if os(iOS)
private enum CameraCaptureResult { case photo(UIImage), video(URL) }
private struct CameraCapturePicker: UIViewControllerRepresentable {
    let videoMode: Bool
    let onCapture: (CameraCaptureResult) -> Void
    let onCancel: () -> Void
    func makeCoordinator() -> Coordinator { Coordinator(onCapture: onCapture, onCancel: onCancel) }
    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}
    func makeUIViewController(context: Context) -> UIImagePickerController {
        let p = UIImagePickerController(); p.sourceType = .camera
        p.mediaTypes = [videoMode ? UTType.movie.identifier : UTType.image.identifier]
        if videoMode { p.cameraDevice = .front; p.videoMaximumDuration = 60 }
        p.delegate = context.coordinator; return p
    }
    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let onCapture: (CameraCaptureResult) -> Void; let onCancel: () -> Void
        init(onCapture: @escaping (CameraCaptureResult) -> Void, onCancel: @escaping () -> Void) {
            self.onCapture = onCapture; self.onCancel = onCancel
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onCancel() }
        func imagePickerController(_ picker: UIImagePickerController,
                                   didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let u = info[.mediaURL] as? URL { onCapture(.video(u)) }
            else if let i = info[.originalImage] as? UIImage { onCapture(.photo(i)) }
            else { onCancel() }
        }
    }
}
#endif
