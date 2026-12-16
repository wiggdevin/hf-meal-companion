import RouteCore
import SwiftUI
import UniformTypeIdentifiers

/// Off the main actor: SwiftUI writes documents on a background thread.
nonisolated struct RouteFile: FileDocument {
    static let readableContentTypes = [UTType.json]
    let data: Data

    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { throw CocoaError(.featureUnsupported) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

/// The only way out of the app: a file the person saves from the Files sheet.
struct ExportButton: View {
    let route: PreparedRoute
    var synthetic = false
    @State private var warning = false
    @State private var exporting = false
    @State private var file: RouteFile?
    @State private var failure: String?

    var body: some View {
        Button {
            if synthetic { export() } else { warning = true }
        } label: {
            Label(synthetic ? "Export synthetic \(route.export.sport.rawValue)" : "Export to Files", systemImage: "square.and.arrow.down")
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .accessibilityHint(synthetic ? "Saves a synthetic test route JSON file" : "Opens privacy confirmation before saving your route JSON file")
        .alert("This file is your real route", isPresented: $warning) {
            Button("Save the file") { export() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It shows the exact places and times, often including your home. Only import it into your own private account. To keep it on this iPhone, save it in On My iPhone, not iCloud Drive.")
        }
        .fileExporter(isPresented: $exporting, document: file, contentTypes: [.json], defaultFilename: name) { result in
            close()
            if case .failure = result { failure = "The file was not saved. Try again or choose another folder." }
        } onCancellation: {
            close()
        }
        .alert("Not exported", isPresented: Binding(present: $failure)) {
            Button("OK") { failure = nil }
        } message: {
            Text(failure ?? "")
        }
    }

    private var name: String {
        let export = route.export
        let day = export.start.iso8601.prefix(10)
        return synthetic
            ? "SYNTHETIC-\(export.sport.rawValue)-route"
            : "PRIVATE-\(export.source.rawValue)-\(export.sport.rawValue)-\(day)-\(export.id.uuidString.prefix(8))"
    }

    private func close() {
        file = nil
        Self.clearLeftovers()
    }

    /// The Files sheet works from a copy in the app's temporary folder, and leaves it there when the
    /// app closes while the sheet is open. Also runs at launch.
    static func clearLeftovers() {
        let files = FileManager.default
        for item in (try? files.contentsOfDirectory(at: .temporaryDirectory, includingPropertiesForKeys: nil)) ?? [] {
            try? files.removeItem(at: item)
        }
    }

    private func export() {
        do {
            file = RouteFile(data: try route.export.json())
            exporting = true
        } catch {
            failure = error.localizedDescription
        }
    }
}

/// What the file will hold. Counts and distance only: no map, because map tiles would send the
/// place to a server.
struct RouteSummary: View {
    let route: PreparedRoute
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let distanceText = Format.distance(route.metres)
        Group {
            metricRow("Distance", value: distanceText)
            metricRow("Points", value: "\(route.kept)")
            metricRow("Parts", value: "\(route.export.segments.count)")
            metricRow("Time zone", value: route.export.tz)
        }
        .accessibilityElement(children: .combine)
        if route.thinned > 0 {
            Text("The file holds at most 10,000 points, so \(route.thinned) were left out evenly along the route.").note()
        }
        if route.dropped > 0 {
            Text("\(route.dropped) points were left out: repeated, alone in their part, or outside the activity’s time.").note()
        }
    }

    @ViewBuilder
    private func metricRow(_ title: String, value: String) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(.secondary)
                Text(value).monospacedDigit()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(title): \(value)")
        } else {
            LabeledContent(title, value: value)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(title): \(value)")
        }
    }
}

enum Format {
    static func distance(_ metres: Double) -> String {
        Measurement(value: metres, unit: UnitLength.meters)
            .formatted(.measurement(width: .abbreviated, usage: .road, numberFormatStyle: .number.precision(.fractionLength(0...2))))
    }

    static func day(_ date: Date) -> String { date.formatted(date: .abbreviated, time: .shortened) }

    static func duration(_ seconds: Double) -> String {
        Duration.seconds(seconds).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .abbreviated, maximumUnitCount: 2))
    }
}

extension Binding where Value == Bool {
    /// True while there is an item. Closing the dialog clears it.
    init<Item: Sendable>(present item: Binding<Item?>) {
        self.init(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })
    }
}

extension Sport {
    var title: String { self == .run ? "Run" : "Ride" }
    var symbol: String { self == .run ? "figure.run" : "figure.outdoor.cycle" }
}

extension Text {
    func note() -> some View { font(.footnote).foregroundStyle(.secondary) }
}
