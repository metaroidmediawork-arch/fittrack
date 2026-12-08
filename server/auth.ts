import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { getStore } from './store.ts';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length > 0
    ? process.env.SESSION_SECRET.trim()
    : EPHEMERAL_SESSION_SECRET;
}

export interface SessionPayload {
  role: 'admin' | 'doctor' | 'patient';
  doctorId?: string;
  doctorCode?: string;
  patientId?: string;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  auth?: SessionPayload;
}

export function hashSecret(secret: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(secret, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifySecret(secret: string, expectedHash: string, salt: string): boolean {
  try {
    const derived = crypto.scryptSync(secret, salt, 64);
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

export function verifyPlaintextSecretConstantTime(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf-8');
    const b = Buffer.from(expectedSig, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SessionPayload;
    if (!decoded || typeof decoded.exp !== 'number' || decoded.exp < Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  return header.slice('Bearer '.length).trim();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload || payload.role !== 'admin') {
    res.status(403).json({ error: 'Grok Admin access required.' });
    return;
  }
  req.auth = payload;
  next();
}

export function requireDoctor(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Doctor sign-in required.' });
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload || payload.role !== 'doctor' || !payload.doctorId) {
    res.status(403).json({ error: 'Doctor portal access required.' });
    return;
  }
  const store = getStore();
  const doc = store.doctors.find((d) => d.id === payload.doctorId);
  if (!doc || doc.status !== 'active') {
    res.status(403).json({ error: 'Doctor license is inactive or not found.' });
    return;
  }
  req.auth = payload;
  next();
}

export function requirePatientAccess(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Sign in as Doctor, Admin, or Patient to access WhatsApp companion.' });
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  const patientId = req.params.patientId;
  const store = getStore();
  const patient = store.patients.find((p) => p.id === patientId);
  if (!patient) {
    res.status(404).json({ error: 'Patient record not found.' });
    return;
  }
  if (payload.role === 'admin') {
    req.auth = payload;
    next();
    return;
  }
  if (payload.role === 'doctor' && payload.doctorId === patient.doctorId) {
    req.auth = payload;
    next();
    return;
  }
  if (payload.role === 'patient' && payload.patientId === patient.id) {
    req.auth = payload;
    next();
    return;
  }
  res.status(403).json({ error: 'Access denied for this patient.' });
}
