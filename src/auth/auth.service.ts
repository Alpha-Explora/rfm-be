import { Injectable, UnauthorizedException, ConflictException } from '@nestjs/common';
import * as crypto from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import type { User } from '@prisma/client';

const ALGORITHM = 'aes-256-gcm';
const TOKEN_SALT = 'rfm-auth-salt-2026';
// Secret used to derive the token-signing key. MUST be provided via env — never
// fall back to a hardcoded value, or anyone reading the source could forge a
// token for any userId (full account takeover). Fail fast if it is missing.
const TOKEN_SECRET = process.env.AUTH_TOKEN_SECRET ?? process.env.ADMIN_SECRET;
if (!TOKEN_SECRET) {
  throw new Error(
    'AUTH_TOKEN_SECRET (or ADMIN_SECRET) must be set. Refusing to start with an insecure default token-signing key.',
  );
}
// Derive a stable 32-byte key for AES-256-GCM encryption
const ENCRYPTION_KEY = crypto.scryptSync(TOKEN_SECRET, TOKEN_SALT, 32);

// PBKDF2 work factor for NEW password hashes. Legacy hashes (2-part format,
// stored at 1000 iterations) still verify and are upgraded on next login.
const PBKDF2_ITERATIONS = 210_000;
const LEGACY_PBKDF2_ITERATIONS = 1000;

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  // ── Token Utilities ──
  createToken(userId: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGORITHM, ENCRYPTION_KEY, iv);
    
    // Payload contains userId and an expiration timestamp (e.g. 7 days from now)
    const payload = JSON.stringify({
      userId,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });

    let encrypted = cipher.update(payload, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');
    
    return `${iv.toString('hex')}:${encrypted}:${authTag}`;
  }

  verifyToken(token: string): string | null {
    try {
      const parts = token.split(':');
      if (parts.length !== 3) return null;
      
      const [ivHex, encrypted, authTagHex] = parts;
      const decipher = crypto.createDecipheriv(ALGORITHM, ENCRYPTION_KEY, Buffer.from(ivHex, 'hex'));
      decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
      
      let decrypted = decipher.update(encrypted, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      
      const payload = JSON.parse(decrypted);
      if (payload.exp < Date.now()) {
        return null; // Token expired
      }
      
      return payload.userId;
    } catch {
      return null;
    }
  }

  // ── Password Hashing ──
  // New format: "salt:iterations:hash". Legacy format "salt:hash" is still
  // accepted (verified at 1000 iterations) and upgraded on next successful login.
  private hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 64, 'sha512').toString('hex');
    return `${salt}:${PBKDF2_ITERATIONS}:${hash}`;
  }

  private verifyPassword(password: string, stored: string): boolean {
    const parts = stored.split(':');
    let salt: string;
    let iterations: number;
    let hash: string;
    if (parts.length === 3) {
      [salt, , hash] = parts;
      iterations = Number(parts[1]) || LEGACY_PBKDF2_ITERATIONS;
    } else if (parts.length === 2) {
      [salt, hash] = parts;
      iterations = LEGACY_PBKDF2_ITERATIONS;
    } else {
      return false;
    }
    const verifyHash = crypto.pbkdf2Sync(password, salt, iterations, 64, 'sha512').toString('hex');
    // Constant-time comparison to avoid leaking match position via timing.
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(verifyHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  // True when a stored hash uses the legacy (weak) format and should be
  // re-hashed with the current work factor after a successful login.
  private isLegacyHash(stored: string): boolean {
    const parts = stored.split(':');
    return parts.length === 2 || (parts.length === 3 && Number(parts[1]) < PBKDF2_ITERATIONS);
  }

  // ── User Operations ──
  async signup(email: string, password: string, name?: string): Promise<{ user: Partial<User>; token: string }> {
    if (!this.prisma.enabled) {
      throw new UnauthorizedException('Database persistence is disabled');
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existing = await (this.prisma as any).user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existing) {
      throw new ConflictException('Email already in use');
    }

    const hashedPassword = this.hashPassword(password);
    const user = await (this.prisma as any).user.create({
      data: {
        email: normalizedEmail,
        password: hashedPassword,
        name: name?.trim(),
      },
    });

    const token = this.createToken(user.id);
    return {
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      token,
    };
  }

  async login(email: string, password: string): Promise<{ user: Partial<User>; token: string }> {
    if (!this.prisma.enabled) {
      throw new UnauthorizedException('Database persistence is disabled');
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await (this.prisma as any).user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user || !this.verifyPassword(password, user.password)) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // Transparently upgrade legacy/weak password hashes on successful login.
    if (this.isLegacyHash(user.password)) {
      try {
        await (this.prisma as any).user.update({
          where: { id: user.id },
          data: { password: this.hashPassword(password) },
        });
      } catch { /* non-fatal: login still succeeds */ }
    }

    const token = this.createToken(user.id);
    return {
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      token,
    };
  }

  async validateUserById(id: string): Promise<Partial<User> | null> {
    if (!this.prisma.enabled) return null;
    const user = await (this.prisma as any).user.findUnique({ where: { id } });
    if (!user) return null;
    return { id: user.id, email: user.email, name: user.name, role: user.role };
  }
}
