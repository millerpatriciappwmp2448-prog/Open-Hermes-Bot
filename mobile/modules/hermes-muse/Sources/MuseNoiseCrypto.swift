import CryptoKit
import Foundation

struct MuseNoiseHandshake: @unchecked Sendable {
  let socket: URLSessionWebSocketTask
  let wsDelegate: MuseWebSocketDelegate
  private static func isOwnerRvChallenge(_ payload: Data) -> Bool {
    let fields = MuseProto.fields(payload)
    guard let att = fields[1], !att.isEmpty,
          let stateData = fields[2],
          let nonce = fields[3], nonce.count == 32 else { return false }
    let state = MuseProto.integer(stateData)
    return state == 1 || state == 2
  }
  func run(timeoutSeconds: UInt64 = 12) async throws -> (send: MuseCipher, recv: MuseCipher) {
    let socket = self.socket
    let timer = MuseTimeoutFlag()
    let timeoutTask = Task {
      try? await Task.sleep(nanoseconds: timeoutSeconds * 1_000_000_000)
      guard !Task.isCancelled else { return }
      await timer.markTimedOut()
      socket.cancel(with: .goingAway, reason: nil)
    }
    defer { timeoutTask.cancel() }
    do {
      var state = MuseNoiseState()
      let ephemeral = Curve25519.KeyAgreement.PrivateKey(); state.e = ephemeral
      let freshness = MuseProto.bytes(1, Data((0..<32).map { _ in UInt8.random(in: .min ... .max) }))
      let msg1 = try state.writeMessage1(ephemeral.publicKey.rawRepresentation, payload: freshness)
      try await socket.send(.data(msg1))
      guard case .data(let data2) = try await socket.receive() else { throw MuseError(message: "Muse handshake returned text") }
      let payload2 = try state.readMessage2(data2)
      if Self.isOwnerRvChallenge(payload2) {
        throw NSError(
          domain: "HermesMuse",
          code: 412,
          userInfo: [NSLocalizedDescriptionKey: "Muse CVM verification required (owner_rv). Open Muse web in Account Management once to complete verification."]
        )
      }
      let msg3 = try state.writeMessage3(Data())
      try await socket.send(.data(msg3))
      let pair = state.split(); return (pair.0, pair.1)
    } catch {
      if await timer.didTimeOut() {
        let snap = wsDelegate.snapshot()
        if !snap.didOpen {
          let detail = snap.httpStatus > 0 ? "（HTTP \(snap.httpStatus)）" : ""
          throw MuseError(message: "Muse WebSocket 连接超时（\(timeoutSeconds)s\(detail)），请检查网络或代理是否放行 metaaivm.com。")
        }
        throw MuseError(message: "Muse 网关 Noise 握手超时（\(timeoutSeconds)s），请检查代理或重试。")
      }
      throw error
    }
  }
}

struct MuseNoiseState {
  var h: Data
  var ck: Data
  var cipher = MuseCipher()
  var e: Curve25519.KeyAgreement.PrivateKey?
  var re: Data?
  var rs: Data?
  var phase = 1
  static let protocolName = "Noise_XX_25519_AESGCM_SHA256"
  init() {
    let padded = Data((MuseNoiseState.protocolName + String(repeating: "\0", count: 32 - MuseNoiseState.protocolName.count)).utf8)
    h = padded
    ck = padded
    mixHash(Data())
  }
  mutating func mixHash(_ data: Data) { h = Data(SHA256.hash(data: h + data)) }
  mutating func mixKey(_ data: Data) { let pair = MuseCrypto.hkdf2(ck: ck, ikm: data); ck = pair.0; cipher = MuseCipher(key: pair.1) }
  mutating func encrypt(_ data: Data) throws -> Data { let out = try cipher.encrypt(data, aad: h); mixHash(out); return out }
  mutating func decrypt(_ data: Data) throws -> Data { let out = try cipher.decrypt(data, aad: h); mixHash(data); return out }
  mutating func writeMessage1(_ publicKey: Data, payload: Data) throws -> Data {
    mixHash(publicKey)
    return publicKey + (try encrypt(payload))
  }
  mutating func readMessage2(_ data: Data) throws -> Data {
    guard data.count >= 96, let e else { throw MuseError(message: "Muse handshake message 2 is invalid") }
    let remoteEphemeral = data.subdata(in: 0..<32)
    re = remoteEphemeral
    mixHash(remoteEphemeral)
    mixKey(MuseCrypto.secret(try e.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: remoteEphemeral))))
    let decryptedStatic = try decrypt(data.subdata(in: 32..<80))
    guard decryptedStatic.count == 32 else { throw MuseError(message: "Muse static key is invalid") }
    rs = decryptedStatic
    mixKey(MuseCrypto.secret(try e.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: decryptedStatic))))
    phase = 2
    return try decrypt(data.subdata(in: 80..<data.count))
  }
  mutating func writeMessage3(_ payload: Data) throws -> Data {
    guard phase == 2, e != nil, let re else { throw MuseError(message: "Muse handshake phase error") }
    let s = Curve25519.KeyAgreement.PrivateKey(); let c1 = try encrypt(s.publicKey.rawRepresentation)
    mixKey(MuseCrypto.secret(try s.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: re))))
    phase = 3; return c1 + (try encrypt(payload))
  }
  mutating func split() -> (MuseCipher, MuseCipher) { let pair = MuseCrypto.hkdf2(ck: ck, ikm: Data()); return (MuseCipher(key: pair.0), MuseCipher(key: pair.1)) }
}

struct MuseCipher: Sendable {
  var key: Data?; var nonce: UInt64 = 0
  init(key: Data? = nil) { self.key = key }
  mutating func encrypt(_ data: Data, aad: Data) throws -> Data {
    guard let key else { return data }
    let box = try AES.GCM.seal(data, using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: MuseCrypto.nonce(nonce)), authenticating: aad)
    nonce += 1
    return box.ciphertext + box.tag
  }
  mutating func decrypt(_ data: Data, aad: Data) throws -> Data {
    guard let key else { return data }; guard data.count >= 16 else { throw MuseError(message: "Muse ciphertext is truncated") }; let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: MuseCrypto.nonce(nonce)), ciphertext: data.dropLast(16), tag: data.suffix(16)); nonce += 1; return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad)
  }
}

enum MuseCrypto {
  static func secret(_ value: SharedSecret) -> Data { value.withUnsafeBytes { Data($0) } }
  static func nonce(_ value: UInt64) -> Data { var data = Data(repeating: 0, count: 12); var n = value.bigEndian; withUnsafeBytes(of: &n) { data.replaceSubrange(4..<12, with: $0) }; return data }
  static func hkdf2(ck: Data, ikm: Data) -> (Data, Data) { let temp = Data(HMAC<SHA256>.authenticationCode(for: ikm, using: SymmetricKey(data: ck))); let one = Data(HMAC<SHA256>.authenticationCode(for: Data([1]), using: SymmetricKey(data: temp))); let two = Data(HMAC<SHA256>.authenticationCode(for: one + Data([2]), using: SymmetricKey(data: temp))); return (one, two) }
}

struct MuseError: LocalizedError, Sendable { let message: String; var errorDescription: String? { message } }

enum MuseProto {
  static func varint(_ value: UInt64) -> Data { var v = value; var out = Data(); repeat { out.append(UInt8(v & 0x7f) | (v > 0x7f ? 0x80 : 0)); v >>= 7 } while v > 0; return out }
  static func uint(_ field: UInt64, _ value: UInt64) -> Data { var out = varint(field << 3); out.append(varint(value)); return out }
  static func bool(_ field: UInt64, _ value: Bool) -> Data { uint(field, value ? 1 : 0) }
  static func bytes(_ field: UInt64, _ value: Data) -> Data { var out = varint((field << 3) | 2); out.append(varint(UInt64(value.count))); out.append(value); return out }
  static func fields(_ data: Data) -> [Int: Data] {
    var index = 0
    var out: [Int: Data] = [:]
    while index < data.count {
      guard let key = readVarint(data, &index), key >> 3 <= UInt64(Int.max) else { break }
      let field = Int(key >> 3)
      switch key & 7 {
      case 0:
        guard let value = readVarint(data, &index) else { return out }
        out[field] = varint(value)
      case 1:
        guard index + 8 <= data.count else { return out }
        out[field] = data.subdata(in: index..<(index + 8))
        index += 8
      case 2:
        guard let rawLength = readVarint(data, &index), rawLength <= UInt64(data.count - index) else { return out }
        let length = Int(rawLength)
        out[field] = data.subdata(in: index..<(index + length))
        index += length
      case 5:
        guard index + 4 <= data.count else { return out }
        out[field] = data.subdata(in: index..<(index + 4))
        index += 4
      default:
        return out
      }
    }
    return out
  }
  static func integer(_ data: Data) -> UInt64 { var index = 0; return readVarint(data, &index) ?? 0 }
  private static func readVarint(_ data: Data, _ index: inout Int) -> UInt64? {
    var value: UInt64 = 0
    for byteIndex in 0..<10 {
      guard index < data.count else { return nil }
      let byte = data[index]
      index += 1
      if byteIndex == 9 && byte > 1 { return nil }
      value |= UInt64(byte & 0x7f) << UInt64(byteIndex * 7)
      if byte & 0x80 == 0 { return value }
    }
    return nil
  }
}
