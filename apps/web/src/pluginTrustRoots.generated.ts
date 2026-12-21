// 构建时由受信任公钥生成；此文件不包含签名私钥。
export const pluginTrustRoots: Record<string, JsonWebKey> = {
  "build-root": {
    "crv": "Ed25519",
    "x": "FhCsUpZMloadng_Ies4xXdDJoYQwARKS7ZI8M0kgOEk",
    "kty": "OKP"
  }
};
