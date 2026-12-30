/**
 * BE3: Authentication for the internal video sync API.
 * BE3: 内部動画同期 API の認証。
 *
 * Uses a high-entropy 256-bit bearer token.
 * 高エントロピーの 256 ビット Bearer トークンを使用する。
 * This module does not expose an HTTP endpoint.
 * このモジュールは HTTP エンドポイントを公開しない。
 */

const TOKEN_PATTERN = /^[0-9a-fA-F]{64}$/;

const encoder = new TextEncoder();

const challenge = encoder.encode("BE3 internal video synchronization authentication v1");

async function importHmacKey(token: string, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(token.toLowerCase()),
    {
      name: "HMAC",
      hash: "SHA-256",
    },
    false,
    usages,
  );
}

export async function verifyVideoSyncAuthorization(
  authorization: string | null,
  configuredSecret: string | undefined,
): Promise<boolean> {
  // Fail closed when the Worker secret is missing.
  // Worker のシークレットがない場合は認証を拒否する。
  if (!configuredSecret || !TOKEN_PATTERN.test(configuredSecret)) {
    return false;
  }

  // Require exactly one Bearer credential.
  // Bearer 認証情報は必ず一つだけ必要。
  if (!authorization?.startsWith("Bearer ")) {
    return false;
  }

  const suppliedToken = authorization.slice("Bearer ".length);

  if (!TOKEN_PATTERN.test(suppliedToken)) {
    return false;
  }

  // Web Crypto performs the cryptographic comparison.
  // 暗号学的な比較は Web Crypto が行う。
  // No direct string equality is used for secret verification.
  // シークレットの検証には直接の文字列比較を使わない。
  const candidateKey = await importHmacKey(suppliedToken, ["sign"]);

  const expectedKey = await importHmacKey(configuredSecret, ["verify"]);

  const signature = await crypto.subtle.sign("HMAC", candidateKey, challenge);

  return crypto.subtle.verify("HMAC", expectedKey, signature, challenge);
}
