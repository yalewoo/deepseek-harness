/** Authenticated physical-record codec for private JSONL session artifacts. @module */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

const MAGIC = Buffer.from('DSHREC1\0')
const HEADER_BYTES = MAGIC.length + 4 + 12 + 16
const MAX_RECORD_BYTES = 256 * 1024 * 1024

/** Deployment configuration for encrypted physical records. */
export interface RecordEncryptionConfig {
  /** Environment variable containing the stable user token. */
  keyEnv: string
  /** Product-specific key-derivation context. */
  context: string
}

/** One complete decoded encrypted stream and its durable physical prefix. */
export interface DecodedRecordStream {
  /** Concatenated provider-native record bytes. */
  bytes: Buffer
  /** Complete encrypted bytes before an incomplete final envelope. */
  committedBytes: number
}

/** AES-256-GCM codec for independently authenticated append records. */
export class EncryptedRecordCodec {
  private readonly key: Buffer
  private readonly aad: Buffer

  /**
   * Create a codec from a high-entropy user token held in an environment variable.
   * @param config - environment source and product key context.
   */
  constructor(config: RecordEncryptionConfig) {
    const token = process.env[config.keyEnv]
    if (token === undefined || token.length < 20) {
      throw new Error(`session-persistence-jsonl: ${config.keyEnv} must contain a user token of at least 20 characters`)
    }
    this.key = Buffer.from(hkdfSync(
      'sha256', Buffer.from(token), Buffer.from(config.context), Buffer.from('session-record/v1'), 32,
    ))
    this.aad = Buffer.from(`dsh-session-record:${config.context}:v1`)
  }

  /**
   * Encrypt one independently appendable provider record.
   * @param plaintext - compressed frame or raw JSONL batch.
   * @returns one length-delimited authenticated envelope.
   */
  encode(plaintext: Buffer | string): Buffer {
    const value = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce)
    cipher.setAAD(this.aad)
    const ciphertext = Buffer.concat([cipher.update(value), cipher.final()])
    const header = Buffer.alloc(HEADER_BYTES)
    MAGIC.copy(header)
    header.writeUInt32BE(ciphertext.length, MAGIC.length)
    nonce.copy(header, MAGIC.length + 4)
    cipher.getAuthTag().copy(header, MAGIC.length + 4 + 12)
    return Buffer.concat([header, ciphertext])
  }

  /**
   * Decode every complete envelope and identify an incomplete final append.
   * @param source - encrypted artifact bytes.
   * @returns concatenated plaintext and complete physical prefix length.
   */
  decode(source: Buffer): DecodedRecordStream {
    const records: Buffer[] = []
    let offset = 0
    while (offset < source.length) {
      if (source.length - offset < HEADER_BYTES) return { bytes: Buffer.concat(records), committedBytes: offset }
      if (!source.subarray(offset, offset + MAGIC.length).equals(MAGIC)) {
        throw new Error(`invalid encrypted session record at byte ${offset}`)
      }
      const ciphertextBytes = source.readUInt32BE(offset + MAGIC.length)
      if (ciphertextBytes > MAX_RECORD_BYTES) throw new Error(`encrypted session record exceeds ${MAX_RECORD_BYTES} bytes`)
      const end = offset + HEADER_BYTES + ciphertextBytes
      if (end > source.length) return { bytes: Buffer.concat(records), committedBytes: offset }
      const nonceStart = offset + MAGIC.length + 4
      const tagStart = nonceStart + 12
      const ciphertextStart = tagStart + 16
      const decipher = createDecipheriv('aes-256-gcm', this.key, source.subarray(nonceStart, tagStart))
      decipher.setAAD(this.aad)
      decipher.setAuthTag(source.subarray(tagStart, ciphertextStart))
      records.push(Buffer.concat([decipher.update(source.subarray(ciphertextStart, end)), decipher.final()]))
      offset = end
    }
    return { bytes: Buffer.concat(records), committedBytes: offset }
  }

  /**
   * Return the complete byte length of the first envelope when available.
   * @param prefix - bytes read from the artifact start.
   * @returns required envelope length, or undefined until its fixed header is complete.
   */
  firstRecordLength(prefix: Buffer): number | undefined {
    if (prefix.length < HEADER_BYTES) return undefined
    if (!prefix.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('invalid encrypted session record header')
    const ciphertextBytes = prefix.readUInt32BE(MAGIC.length)
    if (ciphertextBytes > MAX_RECORD_BYTES) throw new Error(`encrypted session record exceeds ${MAX_RECORD_BYTES} bytes`)
    return HEADER_BYTES + ciphertextBytes
  }
}
