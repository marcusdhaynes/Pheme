// SUR schema-2 iOS/iPadOS. UNCOMPILED (no Xcode). CryptoKit P256 DER.
// APPLE 2.5.2: this shell ships the full app; SUR on iOS may update CONTENT and
// presentation within the reviewed app's purpose only. It must NOT download code
// that adds/changes features. Ship configuration for App Store: interface/logic
// kinds DISABLED (contentOnly=true) until Apple review strategy is approved by
// Marcus; full silent code updates as on Android are NOT App-Store compliant.
import Foundation; import CryptoKit
struct SurUpdater {
 static let url=URL(string:"https://marcusdhaynes.github.io/Pheme/sur/stable.json")!
 static let pin="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEA0fCB3qZud+CflzAu+VH17+TOp1UrrFOyNGmkoZ/ItM9VtG+VlQ0r2mcIgtsjUJslwfSAM+UXjkCVZmDCjR/wA=="
 static let contentOnly=true // 2.5.2 gate - do not flip without review decision
 let root:URL
 func verify(manifest:[String:Any])->Bool{
   guard let sig=manifest["signature"] as? [String:Any],
     sig["algorithm"] as? String=="ecdsa-p256-sha256",
     sig["keyId"] as? String=="somniel-sur-2026-1",
     let v=sig["value"] as? String, let der=Data(base64Encoded:v),
     let spki=Data(base64Encoded:Self.pin),
     let key=try? P256.Signing.PublicKey(derRepresentation:spki),
     let signature=try? P256.Signing.ECDSASignature(derRepresentation:der)
   else { return false }
   var copy=manifest; copy.removeValue(forKey:"signature")
   guard let payload=SurCanonical.encode(copy) else { return false }
   return key.isValidSignature(signature, for: payload) }
 // check(): 6h throttle + ETag (URLSession), validate schema2, reject any file
 // kind != "content" when contentOnly, delta download to objects/<sha256>,
 // SHA256 verify, stage slot + .complete last, provisional, health/rollback.
 // State in UserDefaults (installId, buildNumber, etag, backoffUntil, quarantine).
 // Full port mirrors shared/engine.mjs; CI (macos runner, unsigned) is first compile.
}
enum SurCanonical { static func encode(_ v:Any)->Data? {
  // Sorted keys, safe ints, same escaping as shared/sur.mjs - implement + vector-test in CI
  return nil } } // TODO before ship: do not ship nil canonical
