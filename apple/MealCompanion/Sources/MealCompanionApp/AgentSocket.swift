import Foundation
import Synchronization
import MealCore
import MealPersistence

/// A Unix domain socket only this Mac user can open (mode 0600). The app listens; the CLI and
/// the MCP server connect, send one JSON line and read one JSON line back.
///   ~/Library/Application Support/MealCompanion/agent.sock   the real app
///   <APP_STORE>.sock                                         a test run
///   APP_AGENT_SOCKET=<path>                                  any other place
nonisolated enum AgentSocket {
    static var path: String { path(environment: ProcessInfo.processInfo.environment) }

    static func path(environment env: [String: String]) -> String {
        if let path = env["APP_AGENT_SOCKET"], !path.isEmpty { return path }
        if let store = env["APP_STORE"], !store.isEmpty { return store + ".sock" }
        let dir = URL.applicationSupportDirectory.appending(path: StoreLocation.appFolder, directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: "agent.sock").path
    }

    /// sockaddr_un holds 104 bytes including the terminating zero.
    static func address(_ path: String) throws(AgentError) -> sockaddr_un {
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        guard bytes.count < MemoryLayout.size(ofValue: address.sun_path) else {
            throw .invalid("socket path is too long (over 103 bytes): \(path). Set APP_AGENT_SOCKET to a shorter path")
        }
        withUnsafeMutableBytes(of: &address.sun_path) { raw in
            raw.copyBytes(from: bytes)
            raw[bytes.count] = 0
        }
        return address
    }

    // MARK: App side

    /// Starts listening. `handle` runs on the main actor for each request; it may await.
    static func listen(handle: @escaping @MainActor @Sendable (Data) async -> Data) {
        let path = self.path
        unlink(path)
        let server = socket(AF_UNIX, SOCK_STREAM, 0)
        guard server >= 0, var address = try? address(path) else { return }
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(server, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard bound == 0, Darwin.listen(server, 16) == 0 else {
            FileHandle.standardError.write(Data("agent socket could not listen on \(path): \(String(cString: strerror(errno)))\n".utf8))
            close(server)
            return
        }
        chmod(path, 0o600)
        Thread.detachNewThread { @Sendable in
            while true {
                let client = accept(server, nil, nil)
                guard client >= 0 else { continue }
                Thread.detachNewThread { @Sendable in serve(client, handle: handle) }
            }
        }
    }

    private final class ReplyBox: Sendable {
        let value = Mutex<Data?>(nil)
    }

    private static func serve(_ client: Int32, handle: @escaping @MainActor @Sendable (Data) async -> Data) {
        var timeout = timeval(tv_sec: 5, tv_usec: 0)
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        let request = readLine(client)
        let box = ReplyBox()
        let done = DispatchSemaphore(value: 0)
        Task { @MainActor in
            let reply = await handle(request)
            box.value.withLock { $0 = reply }
            done.signal()
        }
        let reply: Data
        if done.wait(timeout: .now() + 60) == .timedOut {
            reply = AgentError.unavailable("the app did not answer within 60 seconds").json.data()
        } else {
            reply = box.value.withLock { $0 } ?? Data()
        }
        write(client, reply + Data("\n".utf8))
        close(client)
    }

    // MARK: CLI side

    /// Sends one request and returns the reply. Starts the app when it is not running, unless
    /// `launch` is false.
    static func send(_ request: Data, launch: Bool) throws(AgentError) -> Data {
        if let reply = try? exchange(request) { return reply }
        guard launch else { throw .unavailable("Meal Companion is not running. Open it, or leave out --no-launch") }
        try startApp()
        for _ in 0..<50 {
            Thread.sleep(forTimeInterval: 0.2)
            if let reply = try? exchange(request) { return reply }
        }
        throw .unavailable("Meal Companion did not answer within 10 seconds on \(path)")
    }

    private static func exchange(_ request: Data) throws(AgentError) -> Data {
        let client = socket(AF_UNIX, SOCK_STREAM, 0)
        guard client >= 0 else { throw .unavailable("no socket") }
        defer { close(client) }
        var address = try address(path)
        let connected = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(client, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard connected == 0 else { throw .unavailable("not running") }
        write(client, request + Data("\n".utf8))
        var timeout = timeval(tv_sec: 75, tv_usec: 0)
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        return readLine(client)
    }

    /// Opens the app in the background with this process's APP_STORE and APP_AGENT_SOCKET, so a
    /// test run starts a test copy, never the real one.
    private static func startApp() throws(AgentError) {
        let executable = AgentBinary.url
        let bundle = executable.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let env = ProcessInfo.processInfo.environment
        let process = Process()
        if bundle.pathExtension == "app" {
            process.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            var arguments = ["-g"]
            // Only a test run (APP_STORE set) may open a second copy.
            if env["APP_STORE"] != nil { arguments.append("-n") }
            arguments.append(bundle.path)
            for key in ["APP_STORE", "APP_AGENT_SOCKET"] {
                if let value = env[key] { arguments += ["--env", "\(key)=\(value)"] }
            }
            process.arguments = arguments
        } else {
            process.executableURL = executable
            process.arguments = []
        }
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { throw .unavailable("could not start Meal Companion: \(error.localizedDescription)") }
    }

    // MARK: Bytes

    private static func readLine(_ socket: Int32) -> Data {
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 65_536)
        while true {
            let count = read(socket, &buffer, buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
            if buffer[count - 1] == UInt8(ascii: "\n") { break }
        }
        return data
    }

    private static func write(_ socket: Int32, _ data: Data) {
        data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var offset = 0
            while offset < raw.count {
                let sent = Darwin.write(socket, base + offset, raw.count - offset)
                if sent <= 0 { return }
                offset += sent
            }
        }
    }
}
