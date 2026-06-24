import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export type StoredDocument = {
  provider: 'local' | 'supabase' | 'database';
  key: string;
  checksum: string;
  size: number;
};

@Injectable()
export class DocumentStorageService {
  private readonly localRoot = process.env.LOCAL_STORAGE_DIR || path.join(process.cwd(), 'storage', 'documents');
  private readonly supabaseUrl = process.env.SUPABASE_URL;
  private readonly supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  private readonly bucket = process.env.SUPABASE_STORAGE_BUCKET || 'rfm-documents';

  async store(clientId: string, documentId: string, filename: string, buffer: Buffer): Promise<StoredDocument> {
    const checksum = createHash('sha256').update(buffer).digest('hex');
    const safeName = filename.replace(/[^\w.\-() ]/g, '_').slice(0, 140);
    const key = `${clientId}/${documentId}/${Date.now()}-${randomUUID()}-${safeName}`;

    if (this.supabaseUrl && this.supabaseKey) {
      await this.storeSupabase(key, buffer);
      return { provider: 'supabase', key, checksum, size: buffer.length };
    }

    await fs.mkdir(path.dirname(path.join(this.localRoot, key)), { recursive: true });
    await fs.writeFile(path.join(this.localRoot, key), buffer);
    return { provider: 'local', key, checksum, size: buffer.length };
  }

  async read(provider: string | null | undefined, key: string | null | undefined): Promise<Buffer | null> {
    if (!provider || !key) return null;
    if (provider === 'supabase') return this.readSupabase(key);
    if (provider === 'local') {
      try {
        return await fs.readFile(path.join(this.localRoot, key));
      } catch {
        return null;
      }
    }
    return null;
  }

  private async storeSupabase(key: string, buffer: Buffer): Promise<void> {
    const response = await fetch(`${this.supabaseUrl}/storage/v1/object/${this.bucket}/${encodeURIComponentPath(key)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.supabaseKey}`,
        apikey: this.supabaseKey || '',
        'Content-Type': 'application/octet-stream',
        'x-upsert': 'true',
      },
      body: buffer as unknown as BodyInit,
    });
    if (!response.ok) throw new Error(`Supabase storage upload failed: ${response.status}`);
  }

  private async readSupabase(key: string): Promise<Buffer | null> {
    const response = await fetch(`${this.supabaseUrl}/storage/v1/object/${this.bucket}/${encodeURIComponentPath(key)}`, {
      headers: {
        Authorization: `Bearer ${this.supabaseKey}`,
        apikey: this.supabaseKey || '',
      },
    });
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  }
}

function encodeURIComponentPath(value: string): string {
  return value.split('/').map(encodeURIComponent).join('/');
}
