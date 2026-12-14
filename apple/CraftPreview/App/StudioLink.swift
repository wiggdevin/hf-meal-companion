import Foundation
import Network
import Security

/// Keep the app and Supabase on the same loopback origins the Mac preview uses.
/// Each listener has one fixed upstream and accepts connections only on this phone.
final class StudioLink {
    private let listener: NWListener
    private let endpoint: NWEndpoint
    private let tls: NWProtocolTLS.Options
    private let queue = DispatchQueue(label: "craft.preview")
    private var pairs: [ObjectIdentifier: ConnectionPair] = [:]

    init(local: UInt16, remote: UInt16) throws {
        guard let addressFile = Bundle.main.url(forResource: "Studio", withExtension: "txt"),
              let host = try? String(contentsOf: addressFile, encoding: .utf8),
              let address = IPv4Address(host.trimmingCharacters(in: .whitespacesAndNewlines)), let url = Bundle.main.url(forResource: "Studio", withExtension: "cer")
        else { throw URLError(.badURL) }
        let pin = try Data(contentsOf: url)
        endpoint = .hostPort(host: .ipv4(address), port: NWEndpoint.Port(rawValue: remote)!)
        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, trust, complete in
            let trust = sec_trust_copy_ref(trust).takeRetainedValue()
            guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate], let leaf = chain.first
            else { complete(false); return }
            complete((SecCertificateCopyData(leaf) as Data) == pin)
        }, queue)
        self.tls = tls
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: NWEndpoint.Port(rawValue: local)!)
        listener = try NWListener(using: params)
    }

    func start(_ notify: @escaping (Bool) -> Void) {
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready: DispatchQueue.main.async { notify(true) }
            case .failed: DispatchQueue.main.async { notify(false) }
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] local in
            guard let self else { local.cancel(); return }
            let remote = NWConnection(to: self.endpoint, using: NWParameters(tls: self.tls))
            let id = ObjectIdentifier(local)
            let pair = ConnectionPair(local, remote) { [weak self] in self?.pairs[id] = nil }
            self.pairs[id] = pair
            pair.start(on: self.queue)
        }
        listener.start(queue: queue)
    }

    func stop(_ finished: @escaping () -> Void) {
        queue.async {
            self.listener.stateUpdateHandler = { state in
                if case .cancelled = state { finished() }
            }
            self.listener.cancel()
            for pair in Array(self.pairs.values) { pair.close() }
        }
    }
}

private final class ConnectionPair {
    private let local, remote: NWConnection
    private let finished: () -> Void
    private var closed = false
    init(_ local: NWConnection, _ remote: NWConnection, finished: @escaping () -> Void) {
        self.local = local
        self.remote = remote
        self.finished = finished
    }

    func start(on queue: DispatchQueue) {
        for socket in [local, remote] {
            socket.stateUpdateHandler = { [weak self] state in
                switch state {
                case .failed, .waiting, .cancelled: self?.close()
                default: break
                }
            }
            socket.start(queue: queue)
        }
        pump(local, remote)
        pump(remote, local)
    }

    func close() {
        guard !closed else { return }
        closed = true
        local.cancel()
        remote.cancel()
        finished()
    }

    private func pump(_ from: NWConnection, _ to: NWConnection) {
        from.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, done, error in
            guard let self, !self.closed else { return }
            guard let data, !data.isEmpty, error == nil else { self.close(); return }
            to.send(content: data, completion: .contentProcessed { [weak self] error in
                if done || error != nil { self?.close() }
                else { self?.pump(from, to) }
            })
        }
    }
}
