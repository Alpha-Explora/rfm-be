import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { DocumentStorageService } from '../storage/document-storage.service';

export type ClientDocumentDto = {
  id?: string;
  name: string;
  type?: string;
  size?: number;
  content?: string;
  encoding?: 'base64';
};

export type ClientDto = {
  id?: string;
  name: string;
  industry?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  data?: unknown;
  documents?: ClientDocumentDto[];
};

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorageService,
  ) {}

  async list(): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.client.findMany({
      orderBy: { createdAt: 'desc' },
      include: { documents: { orderBy: { createdAt: 'desc' } } },
    });
  }

  async upsert(input: ClientDto): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    const id = input.id || undefined;
    const client = await this.prisma.client.upsert({
      where: { id: id ?? randomUUID() },
      create: {
        ...(id ? { id } : {}),
        name: input.name,
        industry: input.industry || 'Uncategorized',
        contactName: input.contactName,
        email: input.email,
        phone: input.phone,
        profileData: normalizeJson(input.data),
      },
      update: {
        name: input.name,
        industry: input.industry || 'Uncategorized',
        contactName: input.contactName,
        email: input.email,
        phone: input.phone,
        profileData: normalizeJson(input.data),
      },
    });

    if (input.documents?.length) {
      await this.prisma.document.deleteMany({ where: { clientId: client.id } });
      for (const document of input.documents) {
        const documentId = document.id || randomUUID();
        const buffer = document.content ? Buffer.from(document.content, 'base64') : Buffer.alloc(0);
        const stored = buffer.length
          ? await this.storage.store(client.id, documentId, document.name, buffer)
          : { provider: 'database' as const, key: '', checksum: undefined, size: Number(document.size || 0) };
        await this.prisma.document.create({
          data: {
          id: documentId,
          clientId: client.id,
          name: document.name,
          mimeType: document.type || 'application/octet-stream',
          size: stored.size || Number(document.size || 0),
          storageProvider: stored.provider,
          storageKey: stored.key,
          checksum: stored.checksum,
          contentBase64: stored.provider === 'database' ? document.content : undefined,
          extractedChars: 0,
          metadata: { encoding: document.encoding || 'base64' },
          versions: stored.key ? {
            create: {
              version: 1,
              storageProvider: stored.provider,
              storageKey: stored.key,
              checksum: stored.checksum,
              size: stored.size,
            },
          } : undefined,
        },
        });
      }
    }

    return this.find(client.id);
  }

  async find(id: string): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    return this.prisma.client.findUnique({
      where: { id },
      include: { documents: { orderBy: { createdAt: 'desc' } } },
    });
  }

  async getDocumentContent(documentId: string): Promise<{ buffer: Buffer; name: string; mimeType: string } | null> {
    if (!this.prisma.enabled) return null;
    const document = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!document) return null;
    const stored = await this.storage.read(document.storageProvider, document.storageKey);
    const buffer = stored ?? (document.contentBase64 ? Buffer.from(document.contentBase64, 'base64') : null);
    if (!buffer) return null;
    return { buffer, name: document.name, mimeType: document.mimeType };
  }

  async getDocumentIntelligence(documentId: string): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    return this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        name: true,
        mimeType: true,
        storageProvider: true,
        storageKey: true,
        version: true,
        checksum: true,
        extractedChars: true,
        chunks: {
          orderBy: { chunkIndex: 'asc' },
          select: {
            id: true,
            chunkIndex: true,
            content: true,
            pageNumber: true,
            sheetName: true,
            rowStart: true,
            rowEnd: true,
            sourceLabel: true,
            confidence: true,
          },
        },
        versions: {
          orderBy: { version: 'desc' },
        },
      },
    });
  }
}

function normalizeJson(value: unknown): any {
  if (typeof value !== 'string') return value ?? {};
  try {
    return JSON.parse(value);
  } catch {
    return { raw: value };
  }
}
