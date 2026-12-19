import Foundation
import Synchronization
import MealCore
import MealPersistence
nonisolated enum AgentSocket {
    static var path: String { path(environment: ProcessInfo.processInfo.environment) }
    static func path(environment env: [String: String]) -> String {
        if let p = env["APP_AGENT_SOCKET"], !p.isEmpty { return p }
        if let s = env["APP_STORE"], !s.isEmpty { return s + ".sock" }
        let dir = URL.applicationSupportDirectory.appending(path: StoreLocation.appFolder, directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: "agent.sock").path }
    static func address(_ path: String) throws(AgentError) -> sockaddr_un {
        var addr = sockaddr_un(); addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        guard bytes.count < MemoryLayout.size(ofValue: addr.sun_path) else {
            throw .invalid("socket path is too long (over 103 bytes): \(path). Set APP_AGENT_SOCKET to a shorter path")
        }
        withUnsafeMutableBytes(of: &addr.sun_path) { $0.copyBytes(from: bytes); $0[bytes.count] = 0 }
        return addr }
    static func call(_ request: AgentRequest, launch: Bool) -> Result<JSONValue, AgentError> {
        do { return AgentReply.read(try send(try JSONEncoder().encode(request), launch: launch)) }
        catch let e as AgentError { return .failure(e) }
        catch { return .failure(.invalid(String(describing: error))) }
    }
    static func listen(handle: @escaping @MainActor @Sendable (Data) async -> Data) {
        let path = self.path; unlink(path); let srv = socket(AF_UNIX, SOCK_STREAM, 0)
        guard srv >= 0, var addr = try? address(path) else { return }
        let bound = withSockaddr(&addr) { bind(srv, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        guard bound == 0, Darwin.listen(srv, 16) == 0 else {
            FileHandle.standardError.write(Data("agent socket could not listen on \(path): \(String(cString: strerror(errno)))\n".utf8))
            close(srv); return }
        chmod(path, 0o600)
        Thread.detachNewThread { @Sendable in
            while true {
                let c = accept(srv, nil, nil); guard c >= 0 else { continue }
                Thread.detachNewThread { @Sendable in serve(c, handle: handle) }
            }
        }
    }
    private final class ReplyBox: Sendable { let value = Mutex<Data?>(nil) }
    private static func serve(_ fd: Int32, handle: @escaping @MainActor @Sendable (Data) async -> Data) {
        setTimeout(fd, seconds: 5)
        let req = readLine(fd), box = ReplyBox(), done = DispatchSemaphore(value: 0)
        Task { @MainActor in let r = await handle(req); box.value.withLock { $0 = r }; done.signal() }
        let reply = done.wait(timeout: .now() + 60) == .timedOut
            ? AgentError.unavailable("the app did not answer within 60 seconds").json.data()
            : (box.value.withLock { $0 } ?? Data())
        write(fd, reply + Data("\n".utf8)); close(fd)
    }
    static func send(_ request: Data, launch: Bool) throws(AgentError) -> Data {
        if let reply = try? exchange(request) { return reply }
        guard launch else { throw .unavailable("Meal Companion is not running. Open it, or leave out --no-launch") }
        try startApp()
        for _ in 0..<50 { Thread.sleep(forTimeInterval: 0.2); if let r = try? exchange(request) { return r } }
        throw .unavailable("Meal Companion did not answer within 10 seconds on \(path)")
    }
    private static func exchange(_ req: Data) throws(AgentError) -> Data {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0); guard fd >= 0 else { throw .unavailable("no socket") }; defer { close(fd) }
        var addr = try address(path)
        guard withSockaddr(&addr, { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }) == 0 else {
            throw .unavailable("not running")
        }
        write(fd, req + Data("\n".utf8)); setTimeout(fd, seconds: 75); return readLine(fd)
    }
    private static func startApp() throws(AgentError) {
        let exe = AgentBinary.url
        let bundle = exe.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let env = ProcessInfo.processInfo.environment, proc = Process()
        if bundle.pathExtension == "app" {
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            var args = ["-g"] + (env["APP_STORE"] != nil ? ["-n"] : []) + [bundle.path]
            for k in ["APP_STORE", "APP_AGENT_SOCKET"] { if let v = env[k] { args += ["--env", "\(k)=\(v)"] } }
            proc.arguments = args
        } else { proc.executableURL = exe; proc.arguments = [] }
        proc.standardOutput = FileHandle.nullDevice; proc.standardError = FileHandle.nullDevice
        do { try proc.run() } catch { throw .unavailable("could not start Meal Companion: \(error.localizedDescription)") }
    }
    private static func withSockaddr<R>(_ addr: inout sockaddr_un, _ body: (UnsafePointer<sockaddr>) -> R) -> R {
        withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1, body) }
    }
    private static func setTimeout(_ fd: Int32, seconds: Int) {
        var tv = timeval(tv_sec: seconds, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    }
    private static func readLine(_ fd: Int32) -> Data {
        var data = Data(), buf = [UInt8](repeating: 0, count: 65_536)
        while true {
            let n = read(fd, &buf, buf.count); if n <= 0 { break }
            data.append(buf, count: n); if buf[n - 1] == UInt8(ascii: "\n") { break }
        }
        return data }
    private static func write(_ fd: Int32, _ data: Data) {
        data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }; var off = 0
            while off < raw.count { let n = Darwin.write(fd, base + off, raw.count - off); if n <= 0 { return }; off += n }
        }
    }
}
