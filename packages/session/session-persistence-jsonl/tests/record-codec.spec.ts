import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EncryptedRecordCodec } from '../src/record-codec.ts'

const KEY_ENV = 'DSH_TEST_SESSION_USER_TOKEN'

describe('encrypted session record codec', () => {
  beforeEach(() => {
    process.env[KEY_ENV] = 'test-user-token-0123456789abcdef'
  })

  afterEach(() => {
    Reflect.deleteProperty(process.env, KEY_ENV)
  })

  it('authenticates independent append records and reports a torn tail', () => {
    const codec = new EncryptedRecordCodec({ keyEnv: KEY_ENV, context: 'test/session' })
    const first = codec.encode('{"type":"session"}\n')
    const second = codec.encode('{"type":"user/message"}\n')
    const stored = Buffer.concat([first, second])
    expect(stored.includes(Buffer.from('user/message'))).toBe(false)
    expect(codec.decode(stored)).toEqual({
      bytes: Buffer.from('{"type":"session"}\n{"type":"user/message"}\n'),
      committedBytes: stored.length,
    })
    expect(codec.decode(stored.subarray(0, stored.length - 1))).toEqual({
      bytes: Buffer.from('{"type":"session"}\n'),
      committedBytes: first.length,
    })
    stored[stored.length - 1]! ^= 1
    expect(() => codec.decode(stored)).toThrow()
  })

  it('binds ciphertext to the user token and product context', () => {
    const codec = new EncryptedRecordCodec({ keyEnv: KEY_ENV, context: 'test/session' })
    const stored = codec.encode('private')
    process.env[KEY_ENV] = 'different-user-token-0123456789'
    expect(() => new EncryptedRecordCodec({ keyEnv: KEY_ENV, context: 'test/session' }).decode(stored)).toThrow()
    process.env[KEY_ENV] = 'test-user-token-0123456789abcdef'
    expect(() => new EncryptedRecordCodec({ keyEnv: KEY_ENV, context: 'other/session' }).decode(stored)).toThrow()
  })
})
