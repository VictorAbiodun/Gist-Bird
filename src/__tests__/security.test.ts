import { describe, expect, it } from 'vitest';
import {
  MESSAGE_TTL_MS,
  isExpired48h,
  isSafeVoicePath,
  isValidPublicEcdhJwk,
  isValidPushEndpoint,
  sanitizeRedirectPath,
} from '../lib/security';

describe('Cybersecurity Guards', () => {
  it('blocks open-redirect vectors in auth callback next param', () => {
    expect(sanitizeRedirectPath('//evil.com')).toBe('/home');
    expect(sanitizeRedirectPath('https://evil.com/phish')).toBe('/home');
    expect(sanitizeRedirectPath('/\\evil.com')).toBe('/home');
    expect(sanitizeRedirectPath('/home\r\nSet-Cookie: a=1')).toBe('/home');
    expect(sanitizeRedirectPath('javascript:alert(1)')).toBe('/home');
    expect(sanitizeRedirectPath(null)).toBe('/home');

    expect(sanitizeRedirectPath('/chats')).toBe('/chats');
    expect(sanitizeRedirectPath('/chat/123?tab=all')).toBe('/chat/123?tab=all');
  });

  it('rejects private key leakage and invalid JWK structures on E2EE key upload', () => {
    expect(
      isValidPublicEcdhJwk(
        JSON.stringify({
          kty: 'EC',
          crv: 'P-256',
          x: '123456789012345678901234',
          y: 'abcdefghijklmnopqrstuvwxyz',
        })
      )
    ).toBe(true);

    // Reject if private key parameter `d` is included
    expect(
      isValidPublicEcdhJwk(
        JSON.stringify({
          kty: 'EC',
          crv: 'P-256',
          x: '123456789012345678901234',
          y: 'abcdefghijklmnopqrstuvwxyz',
          d: 'secret-private-scalar',
        })
      )
    ).toBe(false);

    // Reject wrong curve / malformed JSON
    expect(
      isValidPublicEcdhJwk(
        JSON.stringify({
          kty: 'EC',
          crv: 'P-384',
          x: '123456789012345678901234',
          y: 'abcdefghijklmnopqrstuvwxyz',
        })
      )
    ).toBe(false);
    expect(isValidPublicEcdhJwk('not-json')).toBe(false);
  });

  it('prevents path traversal and cross-chat storage reads for voice notes', () => {
    const chatId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const otherChatId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const fileId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    expect(isSafeVoicePath(chatId, `${chatId}/${fileId}.enc`)).toBe(true);
    expect(isSafeVoicePath(chatId, `${otherChatId}/${fileId}.enc`)).toBe(false);
    expect(isSafeVoicePath(chatId, `${chatId}/../${otherChatId}/${fileId}.enc`)).toBe(false);
    expect(isSafeVoicePath(chatId, `${chatId}/${fileId}.exe`)).toBe(false);
    expect(isSafeVoicePath('not-a-uuid', `not-a-uuid/${fileId}.enc`)).toBe(false);
  });

  it('enforces exact 48-hour message retention boundary', () => {
    const now = new Date('2026-12-05T12:00:00Z').getTime();
    const within48h = new Date(now - MESSAGE_TTL_MS + 60_000).toISOString();
    const expired48h = new Date(now - MESSAGE_TTL_MS - 60_000).toISOString();

    expect(isExpired48h(within48h, now)).toBe(false);
    expect(isExpired48h(expired48h, now)).toBe(true);
  });

  it('prevents SSRF / insecure push subscription endpoints', () => {
    expect(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123')).toBe(true);
    expect(isValidPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz')).toBe(true);

    expect(isValidPushEndpoint('http://fcm.googleapis.com/fcm/send/abc123')).toBe(false);
    expect(isValidPushEndpoint('https://localhost/push')).toBe(false);
    expect(isValidPushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isValidPushEndpoint('https://192.168.1.10/push')).toBe(false);
    expect(isValidPushEndpoint('https://10.0.0.1/push')).toBe(false);
    expect(isValidPushEndpoint('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isValidPushEndpoint('https://172.16.0.5/push')).toBe(false);
    expect(isValidPushEndpoint('javascript:alert(1)')).toBe(false);
  });
});
