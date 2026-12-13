/** User-token authenticated encryption for local attachment bytes. @module */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import type { DecipherGCM } from 'node:crypto'

const MAGIC = Buffer.from('DSHATT1\0')
const NONCE_BYTES = 12
const TAG_BYTES = 16
const PREFIX_BYTES = MAGIC.length + NONCE_BYTES

/** User-token source and product-specific derivation context. */
export interface AttachmentEncryptionConfig {
  keyEnv: string
  context: string
}

/** AES-256-GCM codec for attachment objects and cache entries. */
export class AttachmentCipher {
  private readonly key: Buffer
  private readonly aad: Buffer

  constructor(config: AttachmentEncryptionConfig) {
    const token = process.env[config.keyEnv]
    if (token === undefined || token.length < 20) {
      throw new Error(`attachment-local: ${config.keyEnv} must contain a user token of at least 20 characters`)
    }
    this.key = Buffer.from(hkdfSync(
      'sha256', Buffer.from(token), Buffer.from(config.context), Buffer.from('attachment-object/v1'), 32,
    ))
    this.aad = Buffer.from(`dsh-attachment:${config.context}:v1`)
  }

  /** Encrypt one bounded object. */
  encrypt(plaintext: Uint8Array): Buffer {
    const nonce = randomBytes(NONCE_BYTES)
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce)
    cipher.setAAD(this.aad)
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    return Buffer.concat([MAGIC, nonce, ciphertext, cipher.getAuthTag()])
  }

  /** Authenticate and decrypt one bounded object. */
  decrypt(envelope: Uint8Array): Buffer {
    const value = Buffer.from(envelope)
    if (value.length < PREFIX_BYTES + TAG_BYTES || !value.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error('invalid encrypted attachment envelope')
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key, value.subarray(MAGIC.length, PREFIX_BYTES))
    decipher.setAAD(this.aad)
    decipher.setAuthTag(value.subarray(value.length - TAG_BYTES))
    return Buffer.concat([decipher.update(value.subarray(PREFIX_BYTES, value.length - TAG_BYTES)), decipher.final()])
  }

  /** Encrypt an arbitrary-size attachment without buffering it in memory. */
  async *encryptStream(plaintext: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
    const nonce = randomBytes(NONCE_BYTES)
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce)
    cipher.setAAD(this.aad)
    yield Buffer.concat([MAGIC, nonce])
    for await (const chunk of plaintext) {
      const encrypted = cipher.update(chunk)
      if (encrypted.length > 0) yield encrypted
    }
    const final = cipher.final()
    if (final.length > 0) yield final
    yield cipher.getAuthTag()
  }

  /** Decrypt a streamed envelope; authentication failure rejects at the final chunk. */
  async *decryptStream(envelope: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
    let prefix = Buffer.alloc(0)
    let tail = Buffer.alloc(0)
    let decipher: DecipherGCM | undefined
    for await (const source of envelope) {
      let chunk = Buffer.from(source)
      if (decipher === undefined) {
        prefix = Buffer.concat([prefix, chunk])
        if (prefix.length < PREFIX_BYTES) continue
        if (!prefix.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('invalid encrypted attachment envelope')
        decipher = createDecipheriv('aes-256-gcm', this.key, prefix.subarray(MAGIC.length, PREFIX_BYTES))
        decipher.setAAD(this.aad)
        chunk = prefix.subarray(PREFIX_BYTES)
        prefix = Buffer.alloc(0)
      }
      const combined = Buffer.concat([tail, chunk])
      if (combined.length <= TAG_BYTES) {
        tail = combined
        continue
      }
      const ciphertextEnd = combined.length - TAG_BYTES
      const plaintext = decipher.update(combined.subarray(0, ciphertextEnd))
      if (plaintext.length > 0) yield plaintext
      tail = combined.subarray(ciphertextEnd)
    }
    if (decipher === undefined || tail.length !== TAG_BYTES) throw new Error('truncated encrypted attachment envelope')
    decipher.setAuthTag(tail)
    const final = decipher.final()
    if (final.length > 0) yield final
  }
}
