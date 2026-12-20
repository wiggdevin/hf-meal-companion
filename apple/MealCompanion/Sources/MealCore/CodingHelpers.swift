import Foundation

struct AnyKey: CodingKey, ExpressibleByStringLiteral, Sendable {
    let stringValue: String
    var intValue: Int? { nil }
    init(_ string: String) { stringValue = string }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
    init(stringLiteral value: String) { stringValue = value }
}

struct EncodedField {
    let write: (inout KeyedEncodingContainer<AnyKey>) throws -> Void
    static func set<T: Encodable>(_ key: String, _ value: T) -> Self { Self { try $0.encode(value, forKey: AnyKey(key)) } }
    static func opt<T: Encodable>(_ key: String, _ value: T?) -> Self { Self { try $0.encodeIfPresent(value, forKey: AnyKey(key)) } }
}

extension Decoder { func anyContainer() throws -> KeyedDecodingContainer<AnyKey> { try container(keyedBy: AnyKey.self) } }
extension Encoder { func anyContainer() -> KeyedEncodingContainer<AnyKey> { container(keyedBy: AnyKey.self) } }

extension KeyedDecodingContainer where Key == AnyKey {
    func req<T: Decodable>(_ key: String) throws -> T { try decode(T.self, forKey: AnyKey(key)) }
    func opt<T: Decodable>(_ key: String) throws -> T? { try decodeIfPresent(T.self, forKey: AnyKey(key)) }

    /// Decodes the first key present with a non-null value, preserving type-mismatch errors.
    func decodeFirstPresent<T: Decodable>(_ keys: String...) throws -> T? { try decodeFirstPresent(keys: keys) }

    func decodeFirstPresent<T: Decodable>(keys: [String]) throws -> T? {
        for key in keys { if let value: T = try decodeIfPresent(T.self, forKey: AnyKey(key)) { return value } }
        return nil
    }
    func decodeFirstRequired<T: Decodable>(_ first: String, _ rest: String...) throws -> T {
        let keys = [first] + rest
        if let value: T = try decodeFirstPresent(keys: keys) { return value }
        return try decode(T.self, forKey: AnyKey(keys[keys.count - 1]))
    }
    func decodeFirstMatching<T: Decodable>(_ type: T.Type = T.self, _ keys: String...) -> T? {
        for key in keys { if let value = try? decodeIfPresent(type, forKey: AnyKey(key)) { return value } }
        return nil
    }
}
extension KeyedEncodingContainer where Key == AnyKey {
    mutating func write(_ fields: EncodedField...) throws { for field in fields { try field.write(&self) } }
}
enum CompactJSON {
    static func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return encoder
    }
}
func allNonNegativeFinite(_ values: Double...) -> Bool { values.allSatisfy { $0.isFinite && $0 >= 0 } }
extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
    func trimmed(max length: Int? = nil) -> String {
        let value = trimmingCharacters(in: .whitespacesAndNewlines)
        return length.map { String(value.prefix($0)) } ?? value
    }
    func trimmedNonEmpty(max length: Int? = nil) -> String? { trimmed(max: length).nilIfEmpty }
}
