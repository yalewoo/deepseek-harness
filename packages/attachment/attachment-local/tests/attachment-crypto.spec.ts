import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AttachmentCipher } from '../src/attachment-crypto.ts'

const KEY_ENV = 'DSH_TEST_ATTACHMENT_USER_TOKEN'

async function collect(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  for await (const chunk of source) chunks.push(chunk)
  return Buffer.concat(chunks)
}

async function* chunks(...values: Uint8Array[]): AsyncIterable<Uint8Array> {
  yield* values
}

describe('attachment cipher', () => {
  beforeEach(() => {
    process.env[KEY_ENV] = 'test-user-token-0123456789abcdef'
  })

  afterEach(() => {
    Reflect.deleteProperty(process.env, KEY_ENV)
  })

  it('encrypts bounded attachment bytes and authenticates token and content', () => {
    const cipher = new AttachmentCipher({ keyEnv: KEY_ENV, context: 'test/attachments' })
    const encrypted = cipher.encrypt(Buffer.from('private image bytes'))
    expect(encrypted.includes(Buffer.from('private image bytes'))).toBe(false)
    expect(cipher.decrypt(encrypted).toString()).toBe('private image bytes')
    encrypted[encrypted.length - 1]! ^= 1
    expect(() => cipher.decrypt(encrypted)).toThrow()
  })

  it('round-trips arbitrary stream boundaries and rejects a wrong token', async () => {
    const cipher = new AttachmentCipher({ keyEnv: KEY_ENV, context: 'test/attachments' })
    const encrypted = await collect(cipher.encryptStream(chunks(
      Buffer.from('first'), Buffer.from('-'), Buffer.from('second'),
    )))
    expect(await collect(cipher.decryptStream(chunks(
      encrypted.subarray(0, 3),
      encrypted.subarray(3, 19),
      encrypted.subarray(19),
    )))).toEqual(Buffer.from('first-second'))
    process.env[KEY_ENV] = 'wrong-user-token-0123456789abcdef'
    const wrong = new AttachmentCipher({ keyEnv: KEY_ENV, context: 'test/attachments' })
    await expect(collect(wrong.decryptStream((async function* () { yield encrypted })()))).rejects.toThrow()
  })
})
