/**
 * Authentication & Per-User RFC 6238 TOTP Client Service (JavaScript).
 * Connects to the backend /api/v1/auth/* endpoints using signed Bearer JWTs held in memory.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;

// Strictly in-memory store for standalone preview fallback (never persisted to localStorage)
const localVaultAccounts = [];

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function encodeBase32(bytes) {
  let result = '';
  let buffer = 0;
  let bitsLeft = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bitsLeft += 8;
    while (bitsLeft >= 5) {
      result += BASE32_ALPHABET[(buffer >> (bitsLeft - 5)) & 0x1f];
      bitsLeft -= 5;
    }
  }
  if (bitsLeft > 0) {
    result += BASE32_ALPHABET[(buffer << (5 - bitsLeft)) & 0x1f];
  }
  return result;
}

function decodeBase32(input) {
  const normalized = input.trim().replace(/[=\s]/g, '').toUpperCase();
  const out = [];
  let buffer = 0;
  let bitsLeft = 0;
  for (let i = 0; i < normalized.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(normalized[i]);
    if (idx === -1) {
      throw new Error('Invalid Base32 TOTP secret');
    }
    buffer = (buffer << 5) | idx;
    bitsLeft += 5;
    if (bitsLeft >= 8) {
      out.push((buffer >> (bitsLeft - 8)) & 0xff);
      bitsLeft -= 8;
    }
  }
  return new Uint8Array(out);
}

export function generateRandomBase32Secret() {
  const raw = new Uint8Array(20);
  crypto.getRandomValues(raw);
  return encodeBase32(raw);
}

export async function generateTotpForSecret(base32Secret, offsetSteps = 0) {
  const keyBytes = decodeBase32(base32Secret);
  const step = Math.floor(Date.now() / 1000 / TOTP_STEP_SECONDS) + offsetSteps;
  const counter = new ArrayBuffer(8);
  const view = new DataView(counter);
  view.setUint32(0, Math.floor(step / 0x100000000), false);
  view.setUint32(4, step >>> 0, false);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, counter));
  const offset = sig[sig.length - 1] & 0x0f;
  const binary =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  return (binary % 1_000_000).toString().padStart(6, '0');
}

async function verifyTotpForSecret(code, base32Secret) {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = await generateTotpForSecret(base32Secret, offset);
    if (expected === trimmed) return true;
  }
  return false;
}

async function hashPassword(password, saltHex) {
  const salt = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt.buffer, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return {
    saltHex: bytesToHex(salt),
    hashHex: bytesToHex(new Uint8Array(derivedBits)),
  };
}

function generatePreviewAccountNumber() {
  const nums = new Uint16Array(3);
  crypto.getRandomValues(nums);
  return Array.from(nums)
    .map(n => (1000 + (n % 9000)).toString())
    .join('-');
}

async function tryFetchJson(url, init) {
  try {
    const res = await fetch(url, init);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return null;
    }
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
  } catch {
    return null;
  }
}

export async function checkBootstrapStatus() {
  const resp = await tryFetchJson('/api/v1/auth/bootstrap-status', { method: 'GET' });
  if (resp && resp.ok && typeof resp.data?.adminInitialized === 'boolean') {
    return { adminInitialized: resp.data.adminInitialized, backendConnected: true };
  }
  return {
    adminInitialized: localVaultAccounts.some(a => a.role === 'ADMIN'),
    backendConnected: false,
  };
}

export async function bootstrapAdminAccount(username, fullName, password) {
  const resp = await tryFetchJson('/api/v1/auth/bootstrap-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, fullName, password }),
  });

  if (resp) {
    if (!resp.ok) {
      throw new Error(resp.data?.message || 'Unable to initialize administrator account.');
    }
    return {
      userId: resp.data.userId,
      username: resp.data.username,
      fullName: resp.data.fullName,
      role: 'ADMIN',
      totpSecret: resp.data.totpSecret,
      otpAuthUri: resp.data.otpAuthUri,
      message: resp.data.message,
      backendConnected: true,
    };
  }

  if (localVaultAccounts.some(a => a.role === 'ADMIN')) {
    throw new Error('Administrator account is already initialized.');
  }
  const normalized = username.trim();
  if (password.length < 10) {
    throw new Error('Admin password must be at least 10 characters.');
  }
  if (localVaultAccounts.some(a => a.username.toLowerCase() === normalized.toLowerCase())) {
    throw new Error('Username is already registered.');
  }

  const { saltHex, hashHex } = await hashPassword(password);
  const totpSecret = generateRandomBase32Secret();
  const userId = `ADM-${bytesToHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase()}`;

  localVaultAccounts.push({
    userId,
    username: normalized,
    fullName: fullName.trim(),
    role: 'ADMIN',
    passwordSaltHex: saltHex,
    passwordHashHex: hashHex,
    totpSecret,
  });

  const otpAuthUri = `otpauth://totp/FraudShieldBank:${encodeURIComponent(normalized)}?secret=${totpSecret}&issuer=FraudShieldBank&algorithm=SHA1&digits=6&period=30`;
  return {
    userId,
    username: normalized,
    fullName: fullName.trim(),
    role: 'ADMIN',
    totpSecret,
    otpAuthUri,
    message: 'Administrator account initialized with a unique personal TOTP secret.',
    backendConnected: false,
  };
}

export async function registerCardholderAccount(username, fullName, accountNumber, password) {
  const resp = await tryFetchJson('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      fullName,
      accountNumber: accountNumber.trim() || undefined,
      password,
    }),
  });

  if (resp) {
    if (!resp.ok) {
      throw new Error(resp.data?.message || 'Registration failed.');
    }
    return {
      userId: resp.data.userId,
      username: resp.data.username,
      fullName: resp.data.fullName,
      role: 'USER',
      accountNumber: resp.data.accountNumber,
      totpSecret: resp.data.totpSecret,
      otpAuthUri: resp.data.otpAuthUri,
      message: resp.data.message,
      backendConnected: true,
    };
  }

  const normalized = username.trim();
  if (password.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }
  if (localVaultAccounts.some(a => a.username.toLowerCase() === normalized.toLowerCase())) {
    throw new Error('Username is already registered.');
  }

  const assignedAccount = accountNumber.trim() || generatePreviewAccountNumber();
  const { saltHex, hashHex } = await hashPassword(password);
  const totpSecret = generateRandomBase32Secret();
  const userId = `USR-${bytesToHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase()}`;

  localVaultAccounts.push({
    userId,
    username: normalized,
    fullName: fullName.trim(),
    accountNumber: assignedAccount,
    role: 'USER',
    passwordSaltHex: saltHex,
    passwordHashHex: hashHex,
    totpSecret,
  });

  const otpAuthUri = `otpauth://totp/FraudShieldBank:${encodeURIComponent(normalized)}?secret=${totpSecret}&issuer=FraudShieldBank&algorithm=SHA1&digits=6&period=30`;
  return {
    userId,
    username: normalized,
    fullName: fullName.trim(),
    role: 'USER',
    accountNumber: assignedAccount,
    totpSecret,
    otpAuthUri,
    message: 'Cardholder account registered with a unique personal TOTP secret.',
    backendConnected: false,
  };
}

export async function loginAccount(identifier, password, totpCode, portal) {
  const resp = await tryFetchJson('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: identifier.trim(),
      password,
      totpCode: totpCode.trim(),
      role: portal,
    }),
  });

  if (resp) {
    if (!resp.ok || !resp.data?.authenticated || !resp.data?.token) {
      throw new Error(resp.data?.message || 'Invalid credentials or authenticator code.');
    }
    return {
      userId: resp.data.userId,
      role: resp.data.role === 'ADMIN' ? 'ADMIN' : 'USER',
      name: resp.data.name,
      accountNumber: resp.data.accountNumber || undefined,
      token: resp.data.token,
      backendConnected: true,
    };
  }

  const lookup = identifier.trim().toLowerCase();
  const account = localVaultAccounts.find(
    a =>
      a.username.toLowerCase() === lookup ||
      (a.accountNumber && a.accountNumber.toLowerCase() === lookup)
  );

  if (!account) {
    throw new Error('Account not found. Enroll or set up your account first.');
  }

  const { hashHex } = await hashPassword(password, account.passwordSaltHex);
  if (hashHex !== account.passwordHashHex) {
    throw new Error('Invalid account credentials or authenticator code.');
  }

  const validTotp = await verifyTotpForSecret(totpCode, account.totpSecret);
  if (!validTotp) {
    throw new Error('Invalid or expired 6-digit Google Authenticator code.');
  }

  if (portal === 'ADMIN' && account.role !== 'ADMIN') {
    throw new Error('Administrator clearance is required to access the Admin Security Portal.');
  }

  return {
    userId: account.userId,
    role: account.role,
    name: account.fullName,
    accountNumber: account.accountNumber,
    token: '',
    backendConnected: false,
  };
}

export async function authorizedFetch(url, token, init = {}) {
  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(url, { ...init, headers });
}
