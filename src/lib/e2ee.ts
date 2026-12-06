export const E2EE_PREFIX = 'e2ee:v1:';
export const VOICE_PREFIX = '__gb_voice_v1__:';

export interface VoiceNotePayload {
  path: string;
  mime: string;
  durationSec: number;
  peaks: number[];
  encrypted: boolean;
}

interface StoredKeyRecord {
  publicKeyJwk: string;
  privateJwk: JsonWebKey;
  fingerprint: string;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is not available in this environment.');
  }
  return subtle;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    const chunk = bytes.subarray(i, i + 0x8000);
    binary += String.fromCharCode(...Array.from(chunk));
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function isE2eePayload(body: string): boolean {
  return typeof body === 'string' && body.startsWith(E2EE_PREFIX);
}

export async function keyFingerprint(publicKeyJwk: string): Promise<string> {
  const parsed = JSON.parse(publicKeyJwk) as { x?: string; y?: string };
  const canonical = `${parsed.x ?? ''}.${parsed.y ?? ''}`;
  const digest = await getSubtle().digest(
    'SHA-256',
    new TextEncoder().encode(canonical)
  );
  return Array.from(new Uint8Array(digest))
    .slice(0, 4)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function generateEcdhKeypair(): Promise<{
  publicKeyJwk: string;
  privateJwk: JsonWebKey;
  privateKey: CryptoKey;
  fingerprint: string;
}> {
  const subtle = getSubtle();
  const kp = (await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  )) as CryptoKeyPair;

  const fullPub = await subtle.exportKey('jwk', kp.publicKey);
  const publicOnly = {
    kty: fullPub.kty,
    crv: fullPub.crv,
    x: fullPub.x,
    y: fullPub.y,
  };
  const publicKeyJwk = JSON.stringify(publicOnly);
  const privateJwk = await subtle.exportKey('jwk', kp.privateKey);
  const fingerprint = await keyFingerprint(publicKeyJwk);

  return {
    publicKeyJwk,
    privateJwk,
    privateKey: kp.privateKey,
    fingerprint,
  };
}

const IDB_NAME = 'gistbird-e2ee';
const IDB_STORE = 'keys';

function idbGet(key: string): Promise<StoredKeyRecord | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction(IDB_STORE, 'readonly');
          const getReq = tx.objectStore(IDB_STORE).get(key);
          getReq.onsuccess = () => resolve((getReq.result as StoredKeyRecord) ?? null);
          getReq.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbSet(key: string, val: StoredKeyRecord): Promise<void> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve();
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(val, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface DeviceKeyRecord {
  publicKeyJwk: string;
  privateJwk: JsonWebKey;
  fingerprint: string;
}

export async function getLocalDeviceKeyRecord(userId: string): Promise<DeviceKeyRecord | null> {
  const storageKey = `gistbird_e2ee_jwk_${userId}`;
  let record: StoredKeyRecord | null = await idbGet(storageKey);

  if (!record && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) record = JSON.parse(raw) as StoredKeyRecord;
    } catch {
      record = null;
    }
  }
  if (!record?.publicKeyJwk || !record?.privateJwk) return null;
  return {
    publicKeyJwk: record.publicKeyJwk,
    privateJwk: record.privateJwk,
    fingerprint: record.fingerprint || (await keyFingerprint(record.publicKeyJwk)),
  };
}

export async function saveDeviceKeypair(userId: string, record: DeviceKeyRecord): Promise<void> {
  const storageKey = `gistbird_e2ee_jwk_${userId}`;
  await idbSet(storageKey, record);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(storageKey, JSON.stringify(record));
    } catch {
      // Ignore quota errors
    }
  }
}

export async function ensureDeviceKeypair(userId: string): Promise<{
  publicKeyJwk: string;
  privateKey: CryptoKey;
  fingerprint: string;
}> {
  const record = await getLocalDeviceKeyRecord(userId);

  if (record?.publicKeyJwk && record?.privateJwk) {
    try {
      const privateKey = await getSubtle().importKey(
        'jwk',
        record.privateJwk,
        { name: 'ECDH', namedCurve: 'P-256' },
        true,
        ['deriveKey', 'deriveBits']
      );
      return {
        publicKeyJwk: record.publicKeyJwk,
        privateKey,
        fingerprint: record.fingerprint,
      };
    } catch {
      // Fall through to regenerate
    }
  }

  const fresh = await generateEcdhKeypair();
  const nextRecord: StoredKeyRecord = {
    publicKeyJwk: fresh.publicKeyJwk,
    privateJwk: fresh.privateJwk,
    fingerprint: fresh.fingerprint,
  };
  await saveDeviceKeypair(userId, nextRecord);
  return {
    publicKeyJwk: fresh.publicKeyJwk,
    privateKey: fresh.privateKey,
    fingerprint: fresh.fingerprint,
  };
}

export async function deriveChatKey(
  myPrivateKey: CryptoKey,
  otherPublicKeyJwk: string,
  chatId: string
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const parsedOther = JSON.parse(otherPublicKeyJwk) as JsonWebKey;
  const peerKey = await subtle.importKey(
    'jwk',
    { kty: parsedOther.kty, crv: parsedOther.crv, x: parsedOther.x, y: parsedOther.y },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await subtle.deriveBits(
    { name: 'ECDH', public: peerKey },
    myPrivateKey,
    256
  );

  const hkdfBase = await subtle.importKey(
    'raw',
    sharedBits,
    'HKDF',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(chatId),
      info: new TextEncoder().encode('gistbird-e2ee-v1'),
    },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptText(
  chatKey: CryptoKey,
  plaintext: string,
  senderFingerprint: string
): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await getSubtle().encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    chatKey,
    toArrayBuffer(encoded)
  );
  return `${E2EE_PREFIX}${senderFingerprint}:${toBase64Url(iv)}:${toBase64Url(
    new Uint8Array(cipherBuf)
  )}`;
}

export async function decryptText(
  chatKey: CryptoKey,
  payload: string
): Promise<
  | { ok: true; plaintext: string }
  | { ok: false; reason: 'not_encrypted' | 'wrong_key' | 'corrupted' }
> {
  if (!isE2eePayload(payload)) {
    return { ok: false, reason: 'not_encrypted' };
  }
  const rest = payload.slice(E2EE_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 3) {
    return { ok: false, reason: 'corrupted' };
  }
  const [, ivB64, ctB64] = parts;
  if (!ivB64 || !ctB64) {
    return { ok: false, reason: 'corrupted' };
  }
  try {
    const iv = fromBase64Url(ivB64);
    const ct = fromBase64Url(ctB64);
    if (iv.length !== 12 || ct.length < 16) {
      return { ok: false, reason: 'corrupted' };
    }
    const plainBuf = await getSubtle().decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      chatKey,
      toArrayBuffer(ct)
    );
    return { ok: true, plaintext: new TextDecoder().decode(plainBuf) };
  } catch {
    return { ok: false, reason: 'wrong_key' };
  }
}

export async function encryptBytes(
  chatKey: CryptoKey,
  data: Uint8Array
): Promise<Uint8Array> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await getSubtle().encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    chatKey,
    toArrayBuffer(data)
  );
  const cipher = new Uint8Array(cipherBuf);
  const packed = new Uint8Array(12 + cipher.length);
  packed.set(iv, 0);
  packed.set(cipher, 12);
  return packed;
}

export async function decryptBytes(
  chatKey: CryptoKey,
  packed: Uint8Array
): Promise<Uint8Array> {
  if (packed.length <= 12) {
    throw new Error('Encrypted payload is too short.');
  }
  const iv = packed.subarray(0, 12);
  const ct = packed.subarray(12);
  const plainBuf = await getSubtle().decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    chatKey,
    toArrayBuffer(ct)
  );
  return new Uint8Array(plainBuf);
}

export function encodeVoicePayload(payload: VoiceNotePayload): string {
  return `${VOICE_PREFIX}${JSON.stringify(payload)}`;
}

export function parseVoicePayload(text: string): VoiceNotePayload | null {
  if (!text || typeof text !== 'string' || !text.startsWith(VOICE_PREFIX)) {
    return null;
  }
  try {
    const raw = JSON.parse(text.slice(VOICE_PREFIX.length)) as Partial<VoiceNotePayload>;
    if (!raw || typeof raw.path !== 'string' || !raw.path) return null;
    if (typeof raw.mime !== 'string' || !raw.mime) return null;
    if (typeof raw.durationSec !== 'number' || !Number.isFinite(raw.durationSec) || raw.durationSec < 0) {
      return null;
    }
    const peaks = Array.isArray(raw.peaks)
      ? raw.peaks.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(0, 48)
      : [];
    return {
      path: raw.path,
      mime: raw.mime,
      durationSec: raw.durationSec,
      peaks,
      encrypted: Boolean(raw.encrypted),
    };
  } catch {
    return null;
  }
}

export function formatVoiceDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
