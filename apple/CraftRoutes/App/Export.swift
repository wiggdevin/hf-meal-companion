import RouteCore
import SwiftUI
import UniformTypeIdentifiers
nonisolated struct RouteFile: FileDocument {
    static let readableContentTypes = [UTType.json]
    let data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { throw CocoaError(.featureUnsupported) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) } }
struct ExportButton: View {
    let route: PreparedRoute
    var synthetic = false
    @State private var warning = false
    @State private var exporting = false
    @State private var file: RouteFile?
    @State private var failure: String?
    var body: some View {
        Button { if synthetic { export() } else { warning = true } } label: {
            Label(synthetic ? "Export synthetic \(route.export.sport.rawValue)" : "Export to Files",
                  systemImage: "square.and.arrow.down").touchRow() }
        .accessibilityHint(synthetic ? "Saves a synthetic test route JSON file"
            : "Opens privacy confirmation before saving your route JSON file")
        .alert("This file is your real route", isPresented: $warning) {
            Button("Save the file") { export() }; Button("Cancel", role: .cancel) {}
        } message: {
            Text("It shows the exact places and times, often including your home. Only import it into your own private "
                + "account. To keep it on this iPhone, save it in On My iPhone, not iCloud Drive.") }
        .fileExporter(isPresented: $exporting, document: file, contentTypes: [.json], defaultFilename: name) { res in
            close(); if case .failure = res { failure = "The file was not saved. Try again or choose another folder." }
        } onCancellation: { close() }
        .alert("Not exported", isPresented: Binding(present: $failure)) { Button("OK") { failure = nil } } message: {
            Text(failure ?? "") } }
    private var name: String {
        let e = route.export
        return synthetic ? "SYNTHETIC-\(e.sport.rawValue)-route"
            : "PRIVATE-\(e.source.rawValue)-\(e.sport.rawValue)-\(e.start.iso8601.prefix(10))-\(e.id.uuidString.prefix(8))" }
    private func close() { file = nil; Self.clearLeftovers() }
    static func clearLeftovers() {
        let fm = FileManager.default
        for item in (try? fm.contentsOfDirectory(at: .temporaryDirectory, includingPropertiesForKeys: nil)) ?? [] {
            try? fm.removeItem(at: item) } }
    private func export() {
        do { file = RouteFile(data: try route.export.json()); exporting = true } catch { failure = error.localizedDescription } }
}
struct RouteSummary: View {
    let route: PreparedRoute
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    var body: some View {
        Group {
            row("Distance", Format.distance(route.metres)); row("Points", "\(route.kept)")
            row("Parts", "\(route.export.segments.count)"); row("Time zone", route.export.tz)
        }.accessibilityElement(children: .combine)
        if route.thinned > 0 {
            Text("The file holds at most 10,000 points, so \(route.thinned) were left out evenly along the route.").note() }
        if route.dropped > 0 {
            Text("\(route.dropped) points were left out: repeated, alone in their part, or outside the activity’s time.").note() } }
    @ViewBuilder private func row(_ title: String, _ value: String) -> some View {
        let v: AnyView = dynamicTypeSize.isAccessibilitySize
            ? AnyView(VStack(alignment: .leading, spacing: 2) { Text(title).foregroundStyle(.secondary); Text(value).monospacedDigit() })
            : AnyView(LabeledContent(title, value: value))
        v.accessibilityElement(children: .ignore).accessibilityLabel("\(title): \(value)") } }
enum Format {
    static func distance(_ m: Double) -> String {
        Measurement(value: m, unit: UnitLength.meters)
            .formatted(.measurement(width: .abbreviated, usage: .road, numberFormatStyle: .number.precision(.fractionLength(0...2)))) }
    static func day(_ date: Date) -> String { date.formatted(date: .abbreviated, time: .shortened) }
    static func duration(_ s: Double) -> String {
        Duration.seconds(s).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .abbreviated, maximumUnitCount: 2)) } }
extension View { func touchRow() -> some View { frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(Rectangle()) } }
extension Binding where Value == Bool {
    init<Item: Sendable>(present item: Binding<Item?>) {
        self.init(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } }) } }
extension Sport {
    var title: String { self == .run ? "Run" : "Ride" }
    var symbol: String { self == .run ? "figure.run" : "figure.outdoor.cycle" } }
extension Text { func note() -> some View { font(.footnote).foregroundStyle(.secondary) } }
