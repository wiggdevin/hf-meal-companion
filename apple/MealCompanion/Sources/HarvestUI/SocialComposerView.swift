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
    case missingVideoKeyframes
    case previewPayloadTooLarge

    public var errorDescription: String? {
        switch self {
        case .missingVideoKeyframes:
            return "Could not extract a moderation preview frame from this video. Try another clip."
        case .previewPayloadTooLarge:
            return "Post preview exceeded the server upload size limit. Try a smaller caption or video."
        }
    }
}

/// Bounds moderation preview thumbnails (`<= 768px`, JPEG quality `0.72`) and verifies base64 / JSON
/// payload limits (`< 1,500,000` chars per frame, `< 2 MB` total request) before uploading media.
public enum SocialMediaPreviewSizer: Sendable {
    public static let maxPreviewDimension: CGFloat = 768
    public static let defaultJPEGQuality: CGFloat = 0.72
    public static let maxSingleFrameBase64Length = 1_500_000
    public static let serverSingleFrameLimit = 1_800_000
    public static let maxTotalFrameBase64Length = 1_600_000
    public static let maxPostPayloadBytesWithFrames = 1_900_000
    public static let maxPostPayloadBytesNoFrames = 500_000

    public static func base64Length(forByteCount bytes: Int) -> Int {
        ((bytes + 2) / 3) * 4
    }

    public static func boundedPreviewJPEG(
        from rawData: Data,
        maxDimension: CGFloat = maxPreviewDimension,
        quality: CGFloat = defaultJPEGQuality
    ) -> Data? {
        guard let source = CGImageSourceCreateWithData(rawData as CFData, nil) else {
            return nil
        }
        let steps: [(CGFloat, CGFloat)] = [
            (maxDimension, quality),
            (maxDimension, 0.52),
            (min(maxDimension, 512), 0.50),
            (min(maxDimension, 384), 0.42),
        ]
        for (dim, q) in steps {
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: max(64, Int(dim.rounded())),
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: false,
            ]
            guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
                  let jpeg = encodeJPEG(cgImage: cgImage, quality: q) else {
                continue
            }
            if base64Length(forByteCount: jpeg.count) < maxSingleFrameBase64Length {
                return jpeg
            }
        }
        return nil
    }

    public static func boundedPreviewJPEG(
        from cgImage: CGImage,
        maxDimension: CGFloat = maxPreviewDimension,
        quality: CGFloat = defaultJPEGQuality
    ) -> Data? {
        let steps: [(CGFloat, CGFloat)] = [
            (maxDimension, quality),
            (maxDimension, 0.52),
            (min(maxDimension, 512), 0.50),
            (min(maxDimension, 384), 0.42),
        ]
        for (dim, q) in steps {
            let scaled = downscaleIfNeeded(cgImage: cgImage, maxDimension: max(64, Int(dim.rounded())))
            guard let jpeg = encodeJPEG(cgImage: scaled, quality: q) else {
                continue
            }
            if base64Length(forByteCount: jpeg.count) < maxSingleFrameBase64Length {
                return jpeg
            }
        }
        return nil
    }

    /// Validates preview frames and total `SocialPostCreateDTO` size BEFORE media upload begins.
    public static func validatedPreviewFrames(
        kind: SocialMediaType,
        previewData: Data?,
        caption: String,
        tribe: JadasTribe,
        city: String?,
        tags: [String],
        recipe: SocialRecipeSummary?,
        mealCostCents: Int?
    ) throws -> [String]? {
        var frames: [String]? = nil
        if let previewData {
            let boundedData: Data?
            if base64Length(forByteCount: previewData.count) < maxSingleFrameBase64Length {
                boundedData = previewData
            } else {
                boundedData = boundedPreviewJPEG(from: previewData)
            }
            if let boundedData {
                let encoded = boundedData.base64EncodedString()
                if encoded.count < maxSingleFrameBase64Length && encoded.count < serverSingleFrameLimit {
                    frames = [encoded]
                }
            }
        }

        if let candidateFrames = frames {
            let totalChars = candidateFrames.reduce(0) { $0 + $1.count }
            let fitsFrameBudget = candidateFrames.allSatisfy { $0.count < maxSingleFrameBase64Length && $0.count < serverSingleFrameLimit }
                && totalChars <= maxTotalFrameBase64Length
            let probeDTO = SocialPostCreateDTO(
                kind: kind,
                caption: caption,
                mediaPath: String(repeating: "a", count: 120),
                posterPath: kind == .video ? String(repeating: "b", count: 120) : nil,
                mimeType: kind == .video ? "video/mp4" : "image/jpeg",
                durationSec: kind == .video ? 60 : nil,
                previewFramesBase64: candidateFrames,
                tribe: tribe,
                city: city,
                tags: tags,
                recipePayload: recipe,
                mealCostCents: mealCostCents
            )
            let payloadSize = (try? JSONEncoder().encode(probeDTO).count) ?? Int.max
            if fitsFrameBudget && payloadSize <= maxPostPayloadBytesWithFrames {
                return candidateFrames
            }
            frames = nil
        }

        if kind == .video {
            if previewData == nil {
                throw SocialMediaPreviewError.missingVideoKeyframes
            }
            throw SocialMediaPreviewError.previewPayloadTooLarge
        }

        // For photo (`image/*`), backend downloads and inspects from `social-media` when `previewFramesBase64`
        // is omitted, provided the JSON envelope fits under the 512 KB no-frames limit.
        let noFramesDTO = SocialPostCreateDTO(
            kind: kind,
            caption: caption,
            mediaPath: String(repeating: "a", count: 120),
            posterPath: nil,
            mimeType: "image/jpeg",
            durationSec: nil,
            previewFramesBase64: nil,
            tribe: tribe,
            city: city,
            tags: tags,
            recipePayload: recipe,
            mealCostCents: mealCostCents
        )
        let noFramesSize = (try? JSONEncoder().encode(noFramesDTO).count) ?? Int.max
        guard noFramesSize <= maxPostPayloadBytesNoFrames else {
            throw SocialMediaPreviewError.previewPayloadTooLarge
        }
        return nil
    }

    private static func downscaleIfNeeded(cgImage: CGImage, maxDimension: Int) -> CGImage {
        let w = cgImage.width
        let h = cgImage.height
        guard w > 0, h > 0 else { return cgImage }
        let longest = max(w, h)
        guard longest > maxDimension else { return cgImage }
        let scale = Double(maxDimension) / Double(longest)
        let targetW = max(1, Int((Double(w) * scale).rounded()))
        let targetH = max(1, Int((Double(h) * scale).rounded()))
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: nil,
            width: targetW,
            height: targetH,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return cgImage
        }
        ctx.interpolationQuality = .high
        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: targetW, height: targetH))
        return ctx.makeImage() ?? cgImage
    }

    private static func encodeJPEG(cgImage: CGImage, quality: CGFloat) -> Data? {
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else {
            return nil
        }
        let props: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
        CGImageDestinationAddImage(dest, cgImage, props as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return out as Data
    }
}

/// Composer for uploading photo/video posts to JADOS with optional recipe, cost, city, video
/// thumbnail extraction (`AVAssetImageGenerator`), camera capture on iOS, and 422 quality-gate handling.
public struct SocialComposerView: SwiftUI.View {
    @Bindable var model: CompanionModel
    private let onPublished: (SocialPost) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var pickedItem: PhotosPickerItem?
    @State private var mediaType: SocialMediaType = .photo
    @State private var mediaData: Data?
    @State private var mediaContentType = "image/jpeg"
    @State private var mediaDurationSec: Double?
    @State private var previewThumbnailData: Data?
    @State private var videoPreviewURL: URL?

    @State private var caption = ""
    @State private var tribe: JadasTribe = .sweet
    @State private var city = ""
    @State private var tagsText = ""
    @State private var mealCostText = ""

    @State private var includeRecipe = false
    @State private var recipeTitle = ""
    @State private var recipeKcalText = ""
    @State private var recipeIngredientsText = ""
    @State private var recipeStepsText = ""

    @State private var isPublishing = false
    @State private var errorMessage: String?

    #if os(iOS)
    @State private var showCameraSheet = false
    @State private var cameraVideoMode = false
    #endif

    public init(model: CompanionModel, onPublished: @escaping (SocialPost) -> Void) {
        self.model = model
        self.onPublished = onPublished
    }

    public var body: some SwiftUI.View {
        Form {
            mediaSection
            detailsSection
            recipeSection
            if let errorMessage {
                Section {
                    StatusBanner(errorMessage, tone: .error)
                }
            }
            Section {
                Button {
                    Task { await publish() }
                } label: {
                    HStack(spacing: HarvestTheme.S.sm) {
                        if isPublishing {
                            ProgressView().tint(HarvestTheme.ground).controlSize(.small)
                                .accessibilityHidden(true)
                        }
                        SwiftUI.Text(isPublishing ? "Uploading & Publishing…" : "Post to JADOS")
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(PillButtonStyle())
                .disabled(isPublishing || mediaData == nil || caption.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .navigationTitle("New JADOS Post")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { dismiss() }
            }
        }
        .onAppear {
            if let cached = model.socialProfile {
                tribe = cached.tribe
                if city.isEmpty { city = cached.city ?? "" }
            }
        }
        .onChange(of: pickedItem) { _, item in
            guard let item else { return }
            Task { await loadPickedItem(item) }
        }
        #if os(iOS)
        .sheet(isPresented: $showCameraSheet) {
            CameraCapturePicker(videoMode: cameraVideoMode) { result in
                showCameraSheet = false
                Task { await handleCameraResult(result) }
            } onCancel: {
                showCameraSheet = false
            }
        }
        #endif
    }

    private var mediaSection: some SwiftUI.View {
        Section("Media") {
            if let thumbData = previewThumbnailData ?? (mediaType == .photo ? mediaData : nil) {
                previewImage(from: thumbData)
                    .frame(maxWidth: .infinity, maxHeight: 220)
                    .clipShape(RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                    .accessibilityLabel(mediaType == .video ? "Selected video preview" : "Selected photo preview")
            } else if let videoURL = videoPreviewURL {
                VideoPlayer(player: AVPlayer(url: videoURL))
                    .frame(height: 220)
                    .clipShape(RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
            }

            let hasMedia = mediaData != nil
            PhotosPicker(
                selection: $pickedItem,
                matching: .any(of: [.images, .videos]),
                photoLibrary: .shared()
            ) {
                SwiftUI.Label(
                    hasMedia ? "Replace Photo or Video" : "Choose Photo or Video",
                    systemImage: "photo.on.rectangle.angled"
                )
            }

            #if os(iOS)
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                AdaptiveStack(spacing: HarvestTheme.S.md) {
                    Button {
                        cameraVideoMode = false
                        showCameraSheet = true
                    } label: {
                        SwiftUI.Label("Take Photo", systemImage: "camera")
                            .accessibleTouchTarget()
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint("Opens the camera to capture a meal photo")

                    Button {
                        cameraVideoMode = true
                        showCameraSheet = true
                    } label: {
                        SwiftUI.Label("Record Video", systemImage: "video")
                            .accessibleTouchTarget()
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint("Opens the camera to record a meal video")
                }
            }
            #endif
        }
    }

    private var detailsSection: some SwiftUI.View {
        Section("Post Details") {
            TextField("Caption (what did you make?)", text: $caption, axis: .vertical)
                .lineLimit(2...5)
            Picker("Tribe", selection: $tribe) {
                ForEach(JadasTribe.allCases) { item in
                    SwiftUI.Text(item.badgeLabel).tag(item)
                }
            }
            .pickerStyle(.segmented)
            TextField("City (optional, e.g. LA)", text: $city)
            TextField("Tags (comma separated)", text: $tagsText)
            TextField("Meal cost USD (optional, e.g. 6.50)", text: $mealCostText)
                #if os(iOS)
                .keyboardType(.decimalPad)
                #endif
        }
    }

    private var recipeSection: some SwiftUI.View {
        Section("Recipe (optional)") {
            Toggle("Attach recipe details", isOn: $includeRecipe)
            if includeRecipe {
                TextField("Recipe title", text: $recipeTitle)
                TextField("Calories (optional)", text: $recipeKcalText)
                    #if os(iOS)
                    .keyboardType(.decimalPad)
                    #endif
                TextField("Ingredients (one per line)", text: $recipeIngredientsText, axis: .vertical)
                    .lineLimit(2...6)
                TextField("Steps (one per line)", text: $recipeStepsText, axis: .vertical)
                    .lineLimit(2...6)
            }
        }
    }

    @ViewBuilder
    private func previewImage(from data: Data) -> some SwiftUI.View {
        #if os(iOS)
        if let uiImage = UIImage(data: data) {
            Image(uiImage: uiImage)
                .resizable()
                .scaledToFill()
        }
        #elseif os(macOS)
        if let nsImage = NSImage(data: data) {
            Image(nsImage: nsImage)
                .resizable()
                .scaledToFill()
        }
        #endif
    }

    // MARK: - Media Processing

    private func loadPickedItem(_ item: PhotosPickerItem) async {
        errorMessage = nil
        let isMovie = item.supportedContentTypes.contains { $0.conforms(to: .movie) || $0.conforms(to: .video) }
        do {
            if isMovie {
                guard let movieData = try await item.loadTransferable(type: Data.self) else {
                    errorMessage = "Could not load selected video."
                    return
                }
                let tempURL = FileManager.default.temporaryDirectory
                    .appending(path: "jadas-picked-\(UUID().uuidString).mov")
                try movieData.write(to: tempURL, options: [.atomic])
                await assignVideo(data: movieData, url: tempURL, contentType: "video/quicktime")
            } else {
                guard let raw = try await item.loadTransferable(type: Data.self) else {
                    errorMessage = "Could not load selected photo."
                    return
                }
                assignPhoto(data: raw)
            }
        } catch {
            errorMessage = "Failed to load media: \(error.localizedDescription)"
        }
    }

    private func assignPhoto(data: Data) {
        let jpeg = Self.jpegData(from: data) ?? data
        mediaType = .photo
        mediaData = jpeg
        mediaContentType = "image/jpeg"
        mediaDurationSec = nil
        previewThumbnailData = SocialMediaPreviewSizer.boundedPreviewJPEG(from: data)
            ?? SocialMediaPreviewSizer.boundedPreviewJPEG(from: jpeg)
        videoPreviewURL = nil
    }

    private func assignVideo(data: Data, url: URL, contentType: String) async {
        mediaType = .video
        mediaData = data
        mediaContentType = contentType
        videoPreviewURL = url
        let (thumb, duration) = await Self.extractVideoMetadata(url: url)
        previewThumbnailData = thumb
        mediaDurationSec = duration
    }

    private static func extractVideoMetadata(url: URL) async -> (thumbnail: Data?, durationSec: Double?) {
        let asset = AVURLAsset(url: url)
        let duration: Double? = await {
            guard let cmDuration = try? await asset.load(.duration) else { return nil }
            let sec = cmDuration.seconds
            guard sec.isFinite, sec > 0 else { return nil }
            return min(65.0, (sec * 10).rounded() / 10)
        }()
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(
            width: SocialMediaPreviewSizer.maxPreviewDimension,
            height: SocialMediaPreviewSizer.maxPreviewDimension
        )
        guard let (cgImage, _) = try? await generator.image(at: .zero) else {
            return (nil, duration)
        }
        return (SocialMediaPreviewSizer.boundedPreviewJPEG(from: cgImage), duration)
    }

    private static func jpegData(from raw: Data) -> Data? {
        #if os(iOS)
        return UIImage(data: raw)?.jpegData(compressionQuality: 0.85)
        #elseif os(macOS)
        guard let rep = NSBitmapImageRep(data: raw) else { return nil }
        return rep.representation(using: .jpeg, properties: [.compressionFactor: 0.85])
        #else
        return raw
        #endif
    }

    #if os(iOS)
    private func handleCameraResult(_ result: CameraCaptureResult) async {
        switch result {
        case .photo(let image):
            if let data = image.jpegData(compressionQuality: 0.85) {
                assignPhoto(data: data)
            }
        case .video(let url):
            if let data = try? Data(contentsOf: url) {
                await assignVideo(data: data, url: url, contentType: "video/mp4")
            }
        }
    }
    #endif

    // MARK: - Publish

    private func publish() async {
        guard let mediaData else { return }
        isPublishing = true
        errorMessage = nil
        defer { isPublishing = false }

        do {
            let trimmedCaption = caption.trimmingCharacters(in: .whitespacesAndNewlines)
            let tags = tagsText
                .split(whereSeparator: { $0 == "," || $0.isWhitespace })
                .map { String($0).replacingOccurrences(of: "#", with: "") }
                .filter { !$0.isEmpty }

            let mealCostCents: Int? = {
                let trimmed = mealCostText.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty, let dollars = Double(trimmed), dollars.isFinite, dollars >= 0 else { return nil }
                return Int((dollars * 100).rounded())
            }()

            let recipe: SocialRecipeSummary? = {
                guard includeRecipe else { return nil }
                let title = recipeTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !title.isEmpty else { return nil }
                let ingredients = recipeIngredientsText
                    .split(separator: "\n")
                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty }
                    .map { SocialRecipeIngredient(name: $0) }
                let steps = recipeStepsText
                    .split(separator: "\n")
                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty }
                let kcal = Double(recipeKcalText.trimmingCharacters(in: .whitespacesAndNewlines))
                return SocialRecipeSummary(
                    title: title,
                    kcal: kcal,
                    ingredients: ingredients,
                    steps: steps
                )
            }()

            // Validate and bound moderation preview frames BEFORE requesting upload URLs or uploading media.
            let previewFrames = try SocialMediaPreviewSizer.validatedPreviewFrames(
                kind: mediaType,
                previewData: previewThumbnailData,
                caption: trimmedCaption,
                tribe: tribe,
                city: city,
                tags: tags,
                recipe: recipe,
                mealCostCents: mealCostCents
            )

            let api = try model.apiClient()

            let mediaSign = try await api.requestSocialUploadURL(
                SocialUploadURLRequest(
                    mimeType: mediaContentType,
                    byteLength: mediaData.count,
                    durationSec: mediaDurationSec
                )
            )
            guard let uploadURL = URL(string: mediaSign.signedUrl) else {
                throw MealAPIError.decoding("Invalid upload URL")
            }
            try await api.uploadBinaryToSignedURL(
                data: mediaData,
                uploadURL: uploadURL,
                contentType: mediaContentType,
                headers: mediaSign.headers ?? [:]
            )

            var posterPath: String?
            if mediaType == .video, let thumbData = previewThumbnailData {
                let thumbSign = try await api.requestSocialUploadURL(
                    SocialUploadURLRequest(
                        mimeType: "image/jpeg",
                        byteLength: thumbData.count
                    )
                )
                if let thumbUpload = URL(string: thumbSign.signedUrl) {
                    try await api.uploadBinaryToSignedURL(
                        data: thumbData,
                        uploadURL: thumbUpload,
                        contentType: "image/jpeg",
                        headers: thumbSign.headers ?? [:]
                    )
                    posterPath = thumbSign.path
                }
            }

            let postDTO = SocialPostCreateDTO(
                kind: mediaType,
                caption: trimmedCaption,
                mediaPath: mediaSign.path,
                posterPath: posterPath,
                mimeType: mediaContentType,
                durationSec: mediaDurationSec,
                previewFramesBase64: previewFrames,
                tribe: tribe,
                city: city,
                tags: tags,
                recipePayload: recipe,
                mealCostCents: mealCostCents
            )
            let created = try await api.createSocialPost(postDTO)
            onPublished(created)
        } catch let apiError as MealAPIError {
            if apiError.isAuthFailure { model.noteAPIError(apiError) }
            switch apiError {
            case .jadasQualityGate(let message):
                errorMessage = message
            case .http(_, _, let message) where !message.isEmpty:
                errorMessage = message
            default:
                errorMessage = apiError.description
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

#if os(iOS)
private enum CameraCaptureResult {
    case photo(UIImage)
    case video(URL)
}

private struct CameraCapturePicker: UIViewControllerRepresentable {
    let videoMode: Bool
    let onCapture: (CameraCaptureResult) -> Void
    let onCancel: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onCapture: onCapture, onCancel: onCancel)
    }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.mediaTypes = videoMode ? [UTType.movie.identifier] : [UTType.image.identifier]
        if videoMode {
            picker.cameraDevice = .front
            picker.videoMaximumDuration = 60
        }
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let onCapture: (CameraCaptureResult) -> Void
        let onCancel: () -> Void

        init(onCapture: @escaping (CameraCaptureResult) -> Void, onCancel: @escaping () -> Void) {
            self.onCapture = onCapture
            self.onCancel = onCancel
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onCancel()
        }

        func imagePickerController(
            _ picker: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
            if let videoURL = info[.mediaURL] as? URL {
                onCapture(.video(videoURL))
            } else if let image = info[.originalImage] as? UIImage {
                onCapture(.photo(image))
            } else {
                onCancel()
            }
        }
    }
}
#endif
