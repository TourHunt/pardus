import Foundation
import Network
import UIKit

/// Serves the bundled web app (the film engine and UI) to the app's WKWebView on the loopback interface only.
/// Why a server and not file:// or a custom scheme: the page uses ES modules and getUserMedia, which need a
/// secure context; http://127.0.0.1 is one. The port is fixed so the page's saved settings and roll (which
/// belong to its origin) survive relaunches. Nothing is reachable from the network: loopback only.
final class LocalServer {
    static let shared = LocalServer()

    let port: UInt16 = 47845
    let webRoot: URL = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
    let captureDir: URL = FileManager.default.temporaryDirectory.appendingPathComponent("captures", isDirectory: true)
    var baseURL: URL { URL(string: "http://127.0.0.1:\(port)/")! }

    private var listener: NWListener?
    private var observing = false
    private let queue = DispatchQueue(label: "pardus.server")

    // The newest camera frame for the film renderer (GET /native/frame.jpg), kept in memory only.
    private let frameLock = NSLock()
    private var latestFrame: Data?
    private var frameSeq = 0

    /// Replaces the frame served at /native/frame.jpg (nil: none until the next one). Any thread.
    func setFrame(_ data: Data?) {
        frameLock.lock()
        latestFrame = data
        if data != nil { frameSeq += 1 }
        frameLock.unlock()
    }

    /// iOS tears down listening sockets of apps that were suspended; without a restart every request from the
    /// already-loaded page ("Load failed") would fail. Called on foreground and whenever the listener fails.
    func ensureRunning() {
        // listener is only ever replaced on main
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if let l = self.listener, case .ready = l.state { return }
            self.listener?.cancel(); self.listener = nil
            self.start(ready: {})
        }
    }

    /// Reads a file published with `publish` (the bridge's fallback when the page can't fetch it).
    func readPublished(_ path: String) -> Data? {
        let prefix = "/native/capture/"
        guard path.hasPrefix(prefix), !path.contains("..") else { return nil }
        return try? Data(contentsOf: captureDir.appendingPathComponent(String(path.dropFirst(prefix.count))))
    }

    /// Starts listening; `ready` runs on the main queue once the port accepts connections.
    func start(ready: @escaping () -> Void) {
        try? FileManager.default.createDirectory(at: captureDir, withIntermediateDirectories: true)
        if !observing {
            observing = true
            NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in self?.ensureRunning() }
        }
        guard listener == nil, let nwPort = NWEndpoint.Port(rawValue: port) else { return DispatchQueue.main.async(execute: ready) }
        let params = NWParameters.tcp
        params.requiredInterfaceType = .loopback
        params.allowLocalEndpointReuse = true
        do {
            let l = try NWListener(using: params, on: nwPort)
            l.newConnectionHandler = { [weak self] c in self?.accept(c) }
            var fired = false
            l.stateUpdateHandler = { [weak self] state in
                switch state {
                case .ready:
                    if !fired { fired = true; DispatchQueue.main.async(execute: ready) }
                case .failed:
                    if !fired { fired = true; DispatchQueue.main.async(execute: ready) }
                    // the port went away under us (suspension, network reset): bring it back shortly
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
                        guard let self, self.listener === l else { return }
                        l.cancel(); self.listener = nil
                        self.start(ready: {})
                    }
                default: break
                }
            }
            l.start(queue: queue)
            listener = l
        } catch {
            NSLog("Pardus server failed to start: \(error)")
            DispatchQueue.main.async(execute: ready)
        }
    }

    /// Writes data where the page can fetch it, returning the page-relative URL.
    func publish(_ data: Data, ext: String) throws -> String {
        let name = UUID().uuidString + "." + ext
        try data.write(to: captureDir.appendingPathComponent(name), options: .atomic)
        return "/native/capture/" + name
    }

    // MARK: - HTTP (GET/HEAD only, one request per connection)

    private func accept(_ c: NWConnection) {
        c.start(queue: queue)
        receive(c, buffer: Data())
    }

    private func receive(_ c: NWConnection, buffer: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            var buf = buffer
            if let data { buf.append(data) }
            if let end = buf.range(of: Data("\r\n\r\n".utf8)) {
                self.respond(c, head: String(decoding: buf[..<end.lowerBound], as: UTF8.self))
            } else if isComplete || error != nil || buf.count > 65536 {
                c.cancel()
            } else {
                self.receive(c, buffer: buf)
            }
        }
    }

    private func respond(_ c: NWConnection, head: String) {
        let requestLine = head.components(separatedBy: "\r\n").first ?? ""
        let parts = requestLine.split(separator: " ")
        guard parts.count >= 2, parts[0] == "GET" || parts[0] == "HEAD" else {
            return send(c, status: "405 Method Not Allowed", type: "text/plain", body: Data())
        }
        var path = String(parts[1]).components(separatedBy: "?")[0]
        path = path.removingPercentEncoding ?? path
        if path.hasSuffix("/") { path += "index.html" }
        guard !path.contains("..") else { return send(c, status: "403 Forbidden", type: "text/plain", body: Data()) }

        if path == "/native/frame.jpg" {
            frameLock.lock()
            let frame = latestFrame, seq = frameSeq
            frameLock.unlock()
            guard let frame else { return send(c, status: "204 No Content", type: "image/jpeg", body: Data(), cache: "no-store") }
            return send(c, status: "200 OK", type: "image/jpeg", body: parts[0] == "HEAD" ? Data() : frame,
                        cache: "no-store", extra: "X-Frame-Seq: \(seq)\r\n")
        }

        let prefix = "/native/capture/"
        let file = path.hasPrefix(prefix)
            ? captureDir.appendingPathComponent(String(path.dropFirst(prefix.count)))
            : webRoot.appendingPathComponent(String(path.dropFirst()))
        guard let body = try? Data(contentsOf: file) else {
            return send(c, status: "404 Not Found", type: "text/plain", body: Data("Not found".utf8))
        }
        send(c, status: "200 OK", type: Self.mime(file.pathExtension), body: parts[0] == "HEAD" ? Data() : body)
    }

    private func send(_ c: NWConnection, status: String, type: String, body: Data, cache: String = "no-cache", extra: String = "") {
        let header = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(body.count)\r\nCache-Control: \(cache)\r\n\(extra)Connection: close\r\n\r\n"
        var out = Data(header.utf8)
        out.append(body)
        // Mark the response as the final message and let the browser close first: cancelling the moment the data
        // was handed to the stack could cut a large photo short, which WebKit reports as "Load failed".
        c.send(content: out, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [weak self] error in
            if error != nil { c.cancel(); return }
            c.receive(minimumIncompleteLength: 1, maximumLength: 1) { _, _, _, _ in c.cancel() }
            self?.queue.asyncAfter(deadline: .now() + 30) { c.cancel() }   // cancelling twice is harmless
        })
    }

    private static func mime(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "webmanifest": return "application/json"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}
