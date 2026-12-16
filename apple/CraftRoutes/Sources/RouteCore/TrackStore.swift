import Foundation

/// Recordings on this phone, one append-only file each, so a crash or a flat battery keeps every
/// point written before it. Never in a backup.
public struct TrackStore: Sendable {
    private let folder: URL

    public init(folder: URL) throws {
        self.folder = folder
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var url = folder
        try url.setResourceValues(values)
    }

    public func create(_ first: TrackEvent, id: UUID) throws -> TrackJournal {
        // Encrypted while the phone is locked, except to the handle that is already open.
        try Data().write(to: file(id), options: [.withoutOverwriting, .completeFileProtectionUnlessOpen])
        let journal = TrackJournal(handle: try FileHandle(forWritingTo: file(id)))
        try journal.append([first])
        return journal
    }

    /// Every readable recording, newest first. One without an end was interrupted, and stops at its
    /// last line.
    public func all() throws -> [RecordedTrack] {
        try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "jsonl" }
            .compactMap { Self.replay(try Data(contentsOf: $0)) }
            .sorted { $0.start > $1.start }
    }

    public func delete(_ id: UUID) throws { try FileManager.default.removeItem(at: file(id)) }

    private func file(_ id: UUID) -> URL { folder.appending(path: "\(id.uuidString).jsonl") }

    /// Stops at the first unreadable line: a crash can cut the last one short.
    static func replay(_ data: Data) -> RecordedTrack? {
        let decoder = JSONDecoder()
        var track: RecordedTrack?
        for line in data.split(separator: UInt8(ascii: "\n")) {
            guard let event = try? decoder.decode(TrackEvent.self, from: line) else { break }
            if track == nil { track = RecordedTrack(event) } else { track?.apply(event) }
            if track == nil { return nil }
        }
        return track
    }
}

public final class TrackJournal {
    private let handle: FileHandle

    init(handle: FileHandle) { self.handle = handle }

    public func append(_ events: [TrackEvent]) throws {
        let encoder = JSONEncoder()
        var data = Data()
        for event in events {
            data += try encoder.encode(event)
            data.append(UInt8(ascii: "\n"))
        }
        try handle.write(contentsOf: data)
    }

    public func close() { try? handle.close() }
}
