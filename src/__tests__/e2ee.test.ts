import { describe, expect, it } from 'vitest';
import {
  decryptBytes,
  decryptText,
  deriveChatKey,
  encodeVoicePayload,
  encryptBytes,
  encryptText,
  generateEcdhKeypair,
  isE2eePayload,
  parseVoicePayload,
} from '../lib/e2ee';

describe('E2EE Web Crypto (ECDH P-256 + HKDF-SHA256 + AES-256-GCM)', () => {
  it('derives identical symmetric keys for Alice and Bob and roundtrips plaintext', async () => {
    const alice = await generateEcdhKeypair();
    const bob = await generateEcdhKeypair();
    const chatId = '11111111-1111-4111-8111-111111111111';

    const aliceKey = await deriveChatKey(alice.privateKey, bob.publicKeyJwk, chatId);
    const bobKey = await deriveChatKey(bob.privateKey, alice.publicKeyJwk, chatId);

    const secret = 'Meet by the library at 4pm — confidential!';
    const wire = await encryptText(aliceKey, secret, alice.fingerprint);

    expect(isE2eePayload(wire)).toBe(true);
    expect(wire).not.toContain(secret);

    const decrypted = await decryptText(bobKey, wire);
    expect(decrypted).toEqual({ ok: true, plaintext: secret });
  });

  it('encrypts and decrypts binary voice note bytes cleanly', async () => {
    const alice = await generateEcdhKeypair();
    const bob = await generateEcdhKeypair();
    const chatId = '22222222-2222-4222-8222-222222222222';

    const aliceKey = await deriveChatKey(alice.privateKey, bob.publicKeyJwk, chatId);
    const bobKey = await deriveChatKey(bob.privateKey, alice.publicKeyJwk, chatId);

    const audio = new Uint8Array([10, 20, 30, 40, 255, 0, 127, 64, 99, 101]);
    const packed = await encryptBytes(aliceKey, audio);

    expect(packed.length).toBeGreaterThan(audio.length + 12);
    const decoded = await decryptBytes(bobKey, packed);
    expect(Array.from(decoded)).toEqual(Array.from(audio));
  });

  it('rejects tampered ciphertext via AES-GCM authentication tag', async () => {
    const alice = await generateEcdhKeypair();
    const bob = await generateEcdhKeypair();
    const chatId = '33333333-3333-4333-8333-333333333333';

    const aliceKey = await deriveChatKey(alice.privateKey, bob.publicKeyJwk, chatId);
    const bobKey = await deriveChatKey(bob.privateKey, alice.publicKeyJwk, chatId);

    const wire = await encryptText(aliceKey, 'Original message', alice.fingerprint);
    const parts = wire.split(':');
    // Flip the leading character inside the ciphertext byte stream (not trailing base64 padding bits)
    const firstChar = parts[4][0];
    parts[4] = (firstChar === 'A' ? 'B' : 'A') + parts[4].slice(1);
    const tampered = parts.join(':');

    const res = await decryptText(bobKey, tampered);
    expect(res.ok).toBe(false);
  });

  it('prevents cross-chat replay using HKDF chatId domain separation', async () => {
    const alice = await generateEcdhKeypair();
    const bob = await generateEcdhKeypair();

    const chatAKey = await deriveChatKey(alice.privateKey, bob.publicKeyJwk, 'chat-aaa');
    const chatBKey = await deriveChatKey(bob.privateKey, alice.publicKeyJwk, 'chat-bbb');

    const wire = await encryptText(chatAKey, 'Only for chat A', alice.fingerprint);
    const res = await decryptText(chatBKey, wire);
    expect(res).toEqual({ ok: false, reason: 'wrong_key' });
  });

  it('blocks decryption with an unrelated third-party keypair (Eve)', async () => {
    const alice = await generateEcdhKeypair();
    const bob = await generateEcdhKeypair();
    const eve = await generateEcdhKeypair();
    const chatId = '44444444-4444-4444-8444-444444444444';

    const aliceKey = await deriveChatKey(alice.privateKey, bob.publicKeyJwk, chatId);
    const eveKey = await deriveChatKey(eve.privateKey, alice.publicKeyJwk, chatId);

    const wire = await encryptText(aliceKey, 'Private bird note', alice.fingerprint);
    const res = await decryptText(eveKey, wire);
    expect(res).toEqual({ ok: false, reason: 'wrong_key' });
  });

  it('never leaks private key field d in exported publicKeyJwk', async () => {
    const kp = await generateEcdhKeypair();
    const parsed = JSON.parse(kp.publicKeyJwk) as Record<string, unknown>;
    expect('d' in parsed).toBe(false);
    expect(parsed.kty).toBe('EC');
    expect(parsed.crv).toBe('P-256');
  });

  it('encodes and validates voice note payloads while rejecting malformed payloads', () => {
    const valid = encodeVoicePayload({
      path: '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.enc',
      mime: 'audio/webm;codecs=opus',
      durationSec: 14,
      peaks: [0.3, 0.7, 0.5],
      encrypted: true,
    });
    expect(parseVoicePayload(valid)).toEqual({
      path: '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.enc',
      mime: 'audio/webm;codecs=opus',
      durationSec: 14,
      peaks: [0.3, 0.7, 0.5],
      encrypted: true,
    });

    expect(parseVoicePayload('regular chat text')).toBeNull();
    expect(parseVoicePayload('__gb_voice_v1__:{invalid')).toBeNull();
    expect(parseVoicePayload('__gb_voice_v1__:{"path":""}')).toBeNull();
  });
});
