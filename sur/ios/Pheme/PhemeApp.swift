import SwiftUI; import WebKit
// WKWebView container, sur:// scheme handler serving slot/bundled, /news/* live proxy.
// Unsigned CI build only; TestFlight/App Store need Apple $99/yr + signing.
@main struct PhemeApp: App { var body: some Scene { WindowGroup { WebView() } } }
struct WebView: UIViewRepresentable {
 func makeUIView(context:Context)->WKWebView{ let v=WKWebView()
   v.load(URLRequest(url:URL(string:"sur://localhost/index.html")!)); return v }
 func updateUIView(_ v:WKWebView,context:Context){} }
