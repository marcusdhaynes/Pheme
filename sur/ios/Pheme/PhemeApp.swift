import SwiftUI
import WebKit

// WKWebView container. sur://localhost is served by SurSchemeHandler below:
//   - the bundled interface in www/ (staged by sur/ios/build-unsigned.sh via
//     sur/tools/stage-interface.sh, copied into the .app as a folder
//     reference, see project.yml) — the whole app ships in the binary, as
//     Apple 2.5.2 requires;
//   - /news/* proxied live to GitHub Pages (news is never bundled);
//   - /sw.js as a no-op (a service worker must not outrank the native shell).
// Downloaded SUR slots are deliberately NOT served here: SurUpdater
// contentOnly stays true, so no interface/logic code is downloaded on iOS
// until Marcus approves an App Store review strategy. Unsigned CI build
// only; TestFlight/App Store need Apple $99/yr + signing.
@main struct PhemeApp: App {
    var body: some Scene { WindowGroup { WebView() } }
}

struct WebView: UIViewRepresentable {
    // Retains the scheme handler for the web view's lifetime.
    final class Coordinator { let handler = SurSchemeHandler() }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(context.coordinator.handler, forURLScheme: "sur")
        let view = WKWebView(frame: .zero, configuration: config)
        view.allowsBackForwardNavigationGestures = true
        view.load(URLRequest(url: URL(string: "sur://localhost/index.html")!))
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

// All handler state is touched on the main queue only: WebKit calls
// start/stop there, and the news proxy hops back to main before delivering.
final class SurSchemeHandler: NSObject, WKURLSchemeHandler {
    private var stopped = Set<ObjectIdentifier>()
    private var newsTasks: [ObjectIdentifier: URLSessionDataTask] = [:]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "localhost" else {
            let fallback = task.request.url ?? URL(string: "sur://localhost/")!
            return send(task, url: fallback, status: 404,
                        mime: "text/plain; charset=utf-8", data: Data("not found".utf8))
        }
        let method = task.request.httpMethod ?? "GET"
        guard method == "GET" || method == "HEAD" else {
            return send(task, url: url, status: 405, mime: "text/plain; charset=utf-8",
                        data: Data("method not allowed".utf8))
        }
        // Decoded, traversal-checked path components. Anything empty, ".",
        // "..", or containing a backslash/NUL is rejected outright, so a
        // request can never escape www/ (or the /Pheme/ news prefix).
        var path = url.path.removingPercentEncoding ?? url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        guard path.hasPrefix("/") else { return notFound(task, url) }
        let parts = path.dropFirst().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !parts.isEmpty,
              parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".."
                  && !$0.contains("\\") && !$0.contains("\0") })
        else { return notFound(task, url) }

        if parts == ["sw.js"] {
            // app.js registers ./sw.js because the host is localhost; an
            // empty worker with no fetch handler changes nothing.
            return send(task, url: url, status: 200,
                        mime: "text/javascript; charset=utf-8",
                        data: Data("// SUR native container: no service worker.\n".utf8))
        }
        if parts.first == "news" { return proxyNews(task, url: url, parts: parts) }
        serveBundled(task, url: url, parts: parts)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task as AnyObject)
        stopped.insert(id)
        newsTasks.removeValue(forKey: id)?.cancel()
    }

    private func serveBundled(_ task: WKURLSchemeTask, url: URL, parts: [String]) {
        guard let resources = Bundle.main.resourceURL else { return notFound(task, url) }
        let root = resources.appendingPathComponent("www", isDirectory: true).standardizedFileURL
        var file = root
        for part in parts { file = file.appendingPathComponent(part) }
        file = file.standardizedFileURL
        // Belt and braces on top of the component check (symlinks etc.).
        guard file.path.hasPrefix(root.path + "/") else { return notFound(task, url) }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory),
              !isDirectory.boolValue,
              let data = try? Data(contentsOf: file)
        else { return notFound(task, url) }
        send(task, url: url, status: 200, mime: mime(for: parts.last ?? ""), data: data)
    }

    private func proxyNews(_ task: WKURLSchemeTask, url: URL, parts: [String]) {
        var components = URLComponents()
        components.scheme = "https"
        components.host = "marcusdhaynes.github.io"
        components.path = "/Pheme/" + parts.joined(separator: "/")
        components.percentEncodedQuery = url.query
        guard let remote = components.url else { return notFound(task, url) }
        var request = URLRequest(url: remote)
        // stories.json is large: revalidate with ETag instead of refetching
        // it whole every launch; URLSession turns a 304 back into the cache.
        request.cachePolicy = .reloadRevalidatingCacheData
        request.timeoutInterval = 20
        let id = ObjectIdentifier(task as AnyObject)
        let sessionTask = URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            DispatchQueue.main.async {
                guard let handler = self else { return }
                handler.newsTasks.removeValue(forKey: id)
                let status = (response as? HTTPURLResponse)?.statusCode ?? 502
                guard let data = data, (200...299).contains(status) else {
                    // news-engine.js treats !r.ok as "Feed unavailable".
                    return handler.send(task, url: url, status: status == 200 ? 502 : status,
                                        mime: "text/plain; charset=utf-8",
                                        data: Data("news unavailable".utf8))
                }
                handler.send(task, url: url, status: status,
                             mime: handler.mime(for: parts.last ?? ""), data: data)
            }
        }
        newsTasks[id] = sessionTask
        sessionTask.resume()
    }

    private func notFound(_ task: WKURLSchemeTask, _ url: URL) {
        send(task, url: url, status: 404, mime: "text/plain; charset=utf-8",
             data: Data("not found".utf8))
    }

    private func send(_ task: WKURLSchemeTask, url: URL, status: Int, mime: String, data: Data) {
        // Calling a task WebKit has stopped throws; never touch it again.
        guard !stopped.contains(ObjectIdentifier(task as AnyObject)) else { return }
        let headers = ["Content-Type": mime,
                       "Content-Length": String(data.count),
                       "Cache-Control": "no-store"]
        guard let response = HTTPURLResponse(url: url, statusCode: status,
                                             httpVersion: "HTTP/1.1", headerFields: headers)
        else { return task.didFailWithError(URLError(.badServerResponse)) }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private func mime(for name: String) -> String {
        switch (name as NSString).pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json; charset=utf-8"
        case "svg": return "image/svg+xml; charset=utf-8"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}
