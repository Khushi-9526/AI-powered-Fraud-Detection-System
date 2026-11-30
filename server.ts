import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type UserRole = 'USER' | 'ADMIN';

interface StoredAccount {
  id: string;
  username: string;
  fullName: string;
  accountNumber: string | null;
  tier: string;
  passwordSalt: string;
  passwordHash: string;
  role: UserRole;
  totpSecret: string;
  enabled: boolean;
  createdAt: string;
}

interface StoredConfig {
  version: number;
  riskThresholdLow: number;
  riskThresholdHigh: number;
  maxSingleTransactionAmount: number;
  velocityLimitPer5Min: number;
  autoBlockAboveScore: number;
  require2FAAboveAmount: number;
  aiModelType: string;
  updatedBy: string;
  updatedAt: string;
}

interface StoredCaseNote {
  id: string;
  alertId: string;
  authorUserId: string;
  authorName: string;
  content: string;
  tag: 'INVESTIGATION' | 'ESCALATION' | 'HANDOFF' | 'VERDICT';
  createdAt: string;
}

interface VaultData {
  accounts: StoredAccount[];
  config: StoredConfig;
  caseAssignments: Record<string, { assignedAnalyst: string; workflowStatus: string }>;
  caseNotes: Record<string, StoredCaseNote[]>;
}

interface AuthenticatedPrincipal {
  userId: string;
  username: string;
  fullName: string;
  accountNumber: string | null;
  role: UserRole;
}

interface AuthedRequest extends Request {
  principal?: AuthenticatedPrincipal;
}

// ---------------------------------------------------------------------------
// Persistent Server-Side Vault (scrypt-hashed passwords + per-user TOTP)
// ---------------------------------------------------------------------------
const DATA_DIR = path.resolve(__dirname, '.data');
const VAULT_FILE = path.join(DATA_DIR, 'vault.json');

const DEFAULT_CONFIG: StoredConfig = {
  version: 1,
  riskThresholdLow: 40,
  riskThresholdHigh: 75,
  maxSingleTransactionAmount: 10000,
  velocityLimitPer5Min: 4,
  autoBlockAboveScore: 85,
  require2FAAboveAmount: 3000,
  aiModelType: 'ENSEMBLE_HYBRID',
  updatedBy: 'System Initializer',
  updatedAt: new Date().toISOString(),
};

function loadVault(): VaultData {
  try {
    if (fs.existsSync(VAULT_FILE)) {
      const raw = fs.readFileSync(VAULT_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<VaultData>;
      return {
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
        config: parsed.config ?? { ...DEFAULT_CONFIG },
        caseAssignments: parsed.caseAssignments ?? {},
        caseNotes: parsed.caseNotes ?? {},
      };
    }
  } catch (err) {
    console.error('Failed to read server vault; initializing fresh store.', err);
  }
  return {
    accounts: [],
    config: { ...DEFAULT_CONFIG },
    caseAssignments: {},
    caseNotes: {},
  };
}

function saveVault(vault: VaultData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  const tmpFile = `${VAULT_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(vault, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, VAULT_FILE);
}

const vault: VaultData = loadVault();

// ---------------------------------------------------------------------------
// Crypto Helpers: scrypt Password Hashing, RFC 6238 Base32 TOTP, HS256 JWT
// ---------------------------------------------------------------------------
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const ALLOWED_NOTE_TAGS = new Set(['INVESTIGATION', 'ESCALATION', 'HANDOFF', 'VERDICT']);
const ALLOWED_WORKFLOW_STATUSES = new Set(['OPEN', 'INVESTIGATING', 'ESCALATED', 'RESOLVED']);

function hashPasswordScrypt(password: string, existingSalt?: string): { salt: string; hash: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64);
  return { salt, hash: derived.toString('hex') };
}

function verifyPasswordScrypt(password: string, salt: string, expectedHexHash: string): boolean {
  const { hash } = hashPasswordScrypt(password, salt);
  const actualBuf = Buffer.from(hash, 'hex');
  const expectedBuf = Buffer.from(expectedHexHash, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function encodeBase32(bytes: Buffer): string {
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

function decodeBase32(input: string): Buffer {
  const normalized = input.trim().replace(/[=\s]/g, '').toUpperCase();
  const out: number[] = [];
  let buffer = 0;
  let bitsLeft = 0;
  for (let i = 0; i < normalized.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(normalized[i]);
    if (idx === -1) {
      throw new Error('Invalid Base32 character in TOTP secret');
    }
    buffer = (buffer << 5) | idx;
    bitsLeft += 5;
    if (bitsLeft >= 8) {
      out.push((buffer >> (bitsLeft - 8)) & 0xff);
      bitsLeft -= 8;
    }
  }
  return Buffer.from(out);
}

function generateUserTotpSecret(): string {
  return encodeBase32(crypto.randomBytes(20));
}

function generateTotpForStep(step: number, keyBytes: Buffer): string {
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  counter.writeUInt32BE(step >>> 0, 4);

  const hash = crypto.createHmac('sha1', keyBytes).update(counter).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary =
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

function verifyUserTotp(code: string, userBase32Secret: string): boolean {
  if (!userBase32Secret || !userBase32Secret.trim()) return false;
  const trimmed = (code || '').trim();
  if (!/^\d{6}$/.test(trimmed)) return false;

  let keyBytes: Buffer;
  try {
    keyBytes = decodeBase32(userBase32Secret);
  } catch {
    return false;
  }
  if (keyBytes.length === 0) return false;

  const currentStep = Math.floor(Date.now() / 1000 / TOTP_STEP_SECONDS);
  const providedBuf = Buffer.from(trimmed, 'utf8');

  for (let step = currentStep - 1; step <= currentStep + 1; step++) {
    const expected = generateTotpForStep(step, keyBytes);
    if (crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), providedBuf)) {
      return true;
    }
  }
  return false;
}

function buildOtpAuthUri(issuer: string, accountLabel: string, secret: string): string {
  const encIssuer = encodeURIComponent(issuer);
  const encLabel = encodeURIComponent(`${issuer}:${accountLabel}`);
  return `otpauth://totp/${encLabel}?secret=${secret}&issuer=${encIssuer}&algorithm=SHA1&digits=6&period=${TOTP_STEP_SECONDS}`;
}

function resolveJwtSecret(): Buffer {
  const configured = (process.env.SECURITY_JWT_SECRET || '').trim();
  if (configured.length >= 32) {
    return Buffer.from(configured, 'utf8');
  }
  if (configured.length > 0) {
    console.warn('SECURITY_JWT_SECRET is shorter than 32 bytes; using an ephemeral 256-bit key for this session.');
  }
  return crypto.randomBytes(32);
}

const JWT_SIGNING_KEY = resolveJwtSecret();
const JWT_EXPIRATION_SECONDS = 86400; // 24 hours

function signJwt(account: StoredAccount): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: account.username,
      uid: account.id,
      role: account.role,
      name: account.fullName,
      acc: account.accountNumber,
      iat: now,
      exp: now + JWT_EXPIRATION_SECONDS,
      jti: crypto.randomUUID(),
    })
  ).toString('base64url');

  const signingInput = `${header}.${payload}`;
  const signature = crypto.createHmac('sha256', JWT_SIGNING_KEY).update(signingInput).digest('base64url');
  return `${signingInput}.${signature}`;
}

function verifyJwt(token: string): AuthenticatedPrincipal | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;

    const signingInput = `${parts[0]}.${parts[1]}`;
    const expectedSig = crypto.createHmac('sha256', JWT_SIGNING_KEY).update(signingInput).digest();
    const providedSig = Buffer.from(parts[2], 'base64url');
    if (expectedSig.length !== providedSig.length || !crypto.timingSafeEqual(expectedSig, providedSig)) {
      return null;
    }

    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== 'number' || claims.exp <= now) return null;

    const stored = vault.accounts.find(a => a.id === claims.uid && a.enabled);
    if (!stored) return null;

    return {
      userId: stored.id,
      username: stored.username,
      fullName: stored.fullName,
      accountNumber: stored.accountNumber,
      role: stored.role,
    };
  } catch {
    return null;
  }
}

function generateAccountNumber(): string {
  const p1 = crypto.randomInt(1000, 10000);
  const p2 = crypto.randomInt(1000, 10000);
  const p3 = crypto.randomInt(1000, 10000);
  return `${p1}-${p2}-${p3}`;
}

// Optional env-based admin bootstrap when both password and username are provided
function bootstrapAdminFromEnv(): void {
  const envPass = (process.env.FRAUD_ADMIN_PASSWORD || '').trim();
  if (!envPass) return;
  if (vault.accounts.some(a => a.role === 'ADMIN')) return;

  const envUser = (process.env.FRAUD_ADMIN_USERNAME || 'admin').trim();
  const envTotp = (process.env.FRAUD_ADMIN_TOTP_SECRET || '').trim() || generateUserTotpSecret();
  const { salt, hash } = hashPasswordScrypt(envPass);

  vault.accounts.push({
    id: `ADM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    username: envUser,
    fullName: 'Security Operations Administrator',
    accountNumber: null,
    tier: 'Security Operations Tier 3',
    passwordSalt: salt,
    passwordHash: hash,
    role: 'ADMIN',
    totpSecret: envTotp,
    enabled: true,
    createdAt: new Date().toISOString(),
  });
  saveVault(vault);
}

bootstrapAdminFromEnv();

// ---------------------------------------------------------------------------
// Auth & RBAC Middleware
// ---------------------------------------------------------------------------
function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized', message: 'Valid Bearer JWT authentication is required.' });
    return;
  }
  const principal = verifyJwt(header.slice(7).trim());
  if (!principal) {
    res.status(401).json({ error: 'Unauthorized', message: 'Invalid or expired authentication token.' });
    return;
  }
  req.principal = principal;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.principal || req.principal.role !== 'ADMIN') {
    res.status(403).json({ error: 'Forbidden', message: 'Administrator role is required.' });
    return;
  }
  next();
}

// ---------------------------------------------------------------------------
// Express Application Setup
// ---------------------------------------------------------------------------
async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // 1. Public Auth Endpoints (no public sample-TOTP endpoint!)
  app.get('/api/v1/auth/bootstrap-status', (_req, res) => {
    res.json({
      adminInitialized: vault.accounts.some(a => a.role === 'ADMIN'),
    });
  });

  app.post('/api/v1/auth/bootstrap-admin', (req, res) => {
    if (vault.accounts.some(a => a.role === 'ADMIN')) {
      res.status(409).json({ error: 'Conflict', message: 'Administrator account is already initialized.' });
      return;
    }

    const username = String(req.body?.username || '').trim();
    const fullName = String(req.body?.fullName || '').trim();
    const password = String(req.body?.password || '');

    if (username.length < 3 || fullName.length < 2 || password.length < 10) {
      res.status(400).json({
        error: 'Validation Failed',
        message: 'Username (3+ chars), full name (2+ chars), and password (10+ chars) are required.',
      });
      return;
    }

    if (vault.accounts.some(a => a.username.toLowerCase() === username.toLowerCase())) {
      res.status(409).json({ error: 'Conflict', message: 'Username is already registered.' });
      return;
    }

    const { salt, hash } = hashPasswordScrypt(password);
    const totpSecret = generateUserTotpSecret();
    const admin: StoredAccount = {
      id: `ADM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      username,
      fullName,
      accountNumber: null,
      tier: 'Security Operations Tier 3',
      passwordSalt: salt,
      passwordHash: hash,
      role: 'ADMIN',
      totpSecret,
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    vault.accounts.push(admin);
    saveVault(vault);

    res.status(201).json({
      userId: admin.id,
      username: admin.username,
      fullName: admin.fullName,
      role: admin.role,
      totpSecret,
      otpAuthUri: buildOtpAuthUri('FraudShieldBank', admin.username, totpSecret),
      message: 'Administrator account initialized. Save this secret in Google Authenticator before signing in.',
    });
  });

  app.post('/api/v1/auth/register', (req, res) => {
    const username = String(req.body?.username || '').trim();
    const fullName = String(req.body?.fullName || '').trim();
    const requestedAcc = String(req.body?.accountNumber || '').trim();
    const password = String(req.body?.password || '');

    if (username.length < 3 || fullName.length < 2 || password.length < 8) {
      res.status(400).json({
        error: 'Validation Failed',
        message: 'Username (3+ chars), full name (2+ chars), and password (8+ chars) are required.',
      });
      return;
    }

    if (vault.accounts.some(a => a.username.toLowerCase() === username.toLowerCase())) {
      res.status(409).json({ error: 'Conflict', message: 'Username is already registered.' });
      return;
    }

    const accountNumber = requestedAcc || generateAccountNumber();
    if (vault.accounts.some(a => a.accountNumber && a.accountNumber.toLowerCase() === accountNumber.toLowerCase())) {
      res.status(409).json({ error: 'Conflict', message: 'Account number is already registered.' });
      return;
    }

    const { salt, hash } = hashPasswordScrypt(password);
    const totpSecret = generateUserTotpSecret();
    const user: StoredAccount = {
      id: `USR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      username,
      fullName,
      accountNumber,
      tier: 'Premier Checking',
      passwordSalt: salt,
      passwordHash: hash,
      role: 'USER', // Always least-privilege USER role
      totpSecret,
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    vault.accounts.push(user);
    saveVault(vault);

    res.status(201).json({
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      accountNumber: user.accountNumber,
      totpSecret,
      otpAuthUri: buildOtpAuthUri('FraudShieldBank', user.username, totpSecret),
      message: 'Cardholder account registered. Save this secret in Google Authenticator before signing in.',
    });
  });

  app.post('/api/v1/auth/login', (req, res) => {
    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');
    const totpCode = String(req.body?.totpCode || '').trim();
    const portal = String(req.body?.role || '').trim().toUpperCase();

    if (!identifier || !password || !/^\d{6}$/.test(totpCode)) {
      res.status(400).json({
        authenticated: false,
        message: 'Identifier, password, and a 6-digit authenticator code are required.',
      });
      return;
    }

    const lookup = identifier.toLowerCase();
    const account = vault.accounts.find(
      a =>
        a.enabled &&
        (a.username.toLowerCase() === lookup ||
          (a.accountNumber && a.accountNumber.toLowerCase() === lookup))
    );

    if (!account || !verifyPasswordScrypt(password, account.passwordSalt, account.passwordHash)) {
      res.status(401).json({
        authenticated: false,
        message: 'Invalid account username/account number or password.',
      });
      return;
    }

    if (!verifyUserTotp(totpCode, account.totpSecret)) {
      res.status(401).json({
        authenticated: false,
        message: 'Invalid or expired 6-digit Google Authenticator code.',
      });
      return;
    }

    if (portal === 'ADMIN' && account.role !== 'ADMIN') {
      res.status(403).json({
        authenticated: false,
        message: 'Administrator clearance is required to access the Admin Security Portal.',
      });
      return;
    }

    const token = signJwt(account);
    res.json({
      authenticated: true,
      userId: account.id,
      token,
      role: account.role,
      name: account.fullName,
      accountNumber: account.accountNumber,
      tier: account.tier,
      message: 'Authentication successful via verified credentials and per-user TOTP.',
      serverTimeEpoch: Math.floor(Date.now() / 1000),
    });
  });

  app.get('/api/v1/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json(req.principal);
  });

  // 2. Protected Admin Endpoints (strictly ROLE_ADMIN)
  app.get('/api/v1/admin/config', requireAuth, requireAdmin, (_req, res) => {
    res.json(vault.config);
  });

  app.post('/api/v1/admin/config', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const low = Number(req.body?.riskThresholdLow);
    const high = Number(req.body?.riskThresholdHigh);
    const autoBlock = Number(req.body?.autoBlockAboveScore);
    const maxSingle = Number(req.body?.maxSingleTransactionAmount);
    const velocity = Number(req.body?.velocityLimitPer5Min);
    const req2fa = Number(req.body?.require2FAAboveAmount);

    if (
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      !Number.isFinite(autoBlock) ||
      low < 1 ||
      high > 99 ||
      autoBlock > 100 ||
      low >= high ||
      high > autoBlock ||
      !Number.isFinite(maxSingle) ||
      maxSingle < 1 ||
      !Number.isFinite(velocity) ||
      velocity < 1 ||
      !Number.isFinite(req2fa) ||
      req2fa < 1
    ) {
      res.status(400).json({
        error: 'Bad Request',
        message: 'Invalid threshold configuration bounds.',
      });
      return;
    }

    vault.config = {
      version: vault.config.version + 1,
      riskThresholdLow: Math.round(low),
      riskThresholdHigh: Math.round(high),
      maxSingleTransactionAmount: maxSingle,
      velocityLimitPer5Min: Math.round(velocity),
      autoBlockAboveScore: Math.round(autoBlock),
      require2FAAboveAmount: req2fa,
      aiModelType: String(req.body?.aiModelType || 'ENSEMBLE_HYBRID').slice(0, 64),
      updatedBy: `${req.principal!.fullName} (${req.principal!.username})`,
      updatedAt: new Date().toISOString(),
    };
    saveVault(vault);
    res.json(vault.config);
  });

  app.get('/api/v1/admin/cases/:alertId/notes', requireAuth, requireAdmin, (req, res) => {
    const alertId = String(req.params.alertId || '');
    res.json(vault.caseNotes[alertId] || []);
  });

  app.post('/api/v1/admin/cases/:alertId/notes', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const alertId = String(req.params.alertId || '');
    const content = String(req.body?.content || '').trim();
    const tag = String(req.body?.tag || 'INVESTIGATION').trim().toUpperCase();

    if (content.length < 3 || content.length > 2000) {
      res.status(400).json({ error: 'Validation Failed', message: 'Note content must be 3 to 2000 characters.' });
      return;
    }
    if (!ALLOWED_NOTE_TAGS.has(tag)) {
      res.status(400).json({ error: 'Validation Failed', message: 'Invalid note tag.' });
      return;
    }

    const note: StoredCaseNote = {
      id: `NOTE-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      alertId,
      authorUserId: req.principal!.userId,
      authorName: req.principal!.fullName,
      content,
      tag: tag as StoredCaseNote['tag'],
      createdAt: new Date().toISOString(),
    };
    vault.caseNotes[alertId] = [...(vault.caseNotes[alertId] || []), note];
    saveVault(vault);
    res.status(201).json(note);
  });

  app.patch('/api/v1/admin/cases/:alertId/assign', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const alertId = String(req.params.alertId || '');
    const assignedAnalyst = String(req.body?.assignedAnalyst || '').trim();
    const workflowStatus = String(req.body?.workflowStatus || '').trim().toUpperCase();

    if (assignedAnalyst.length < 2 || !ALLOWED_WORKFLOW_STATUSES.has(workflowStatus)) {
      res.status(400).json({ error: 'Validation Failed', message: 'Valid assignee and workflowStatus are required.' });
      return;
    }

    vault.caseAssignments[alertId] = { assignedAnalyst, workflowStatus };
    const handoffNote: StoredCaseNote = {
      id: `NOTE-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      alertId,
      authorUserId: req.principal!.userId,
      authorName: req.principal!.fullName,
      content: `Assigned case to ${assignedAnalyst} with status ${workflowStatus}.`,
      tag: 'HANDOFF',
      createdAt: new Date().toISOString(),
    };
    vault.caseNotes[alertId] = [...(vault.caseNotes[alertId] || []), handoffNote];
    saveVault(vault);
    res.json({ alertId, assignedAnalyst, workflowStatus });
  });

  // 3. Frontend Serving (Vite middleware in dev, static dist in prod)
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI-Powered Fraud Detection Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
