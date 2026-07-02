import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

export interface CreateEmailDraftDto {
  purpose: string;
  subject: string;
  body: string;
  toEmail?: string;
  decisionId?: string;
  createdBy?: string;
  metadata?: unknown;
}

export interface UpdateEmailDto {
  status?: string;
  subject?: string;
  body?: string;
  toEmail?: string;
}

const ALLOWED_STATUSES = new Set(['DRAFT', 'APPROVED', 'SENT', 'DISCARDED']);

@Injectable()
export class EmailsService {
  constructor(private readonly prisma: PrismaService) {}

  async createDraft(clientId: string, dto: CreateEmailDraftDto): Promise<unknown> {
    if (!this.prisma.enabled) {
      throw new UnauthorizedException('Database persistence is disabled');
    }
    return this.prisma.clientEmail.create({
      data: {
        clientId,
        status: 'DRAFT',
        purpose: dto.purpose,
        subject: dto.subject,
        body: dto.body,
        toEmail: dto.toEmail,
        decisionId: dto.decisionId,
        createdBy: dto.createdBy,
        metadata: dto.metadata as never,
      },
    });
  }

  async listForClient(clientId: string, status?: string): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.clientEmail.findMany({
      where: { clientId, ...(status ? { status } : {}) },
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(id: string, dto: UpdateEmailDto): Promise<unknown> {
    if (!this.prisma.enabled) {
      throw new UnauthorizedException('Database persistence is disabled');
    }
    if (dto.status && !ALLOWED_STATUSES.has(dto.status)) {
      throw new UnauthorizedException(`Invalid status "${dto.status}"`);
    }
    const existing = await this.prisma.clientEmail.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Email draft not found');
    return this.prisma.clientEmail.update({
      where: { id },
      data: {
        status: dto.status,
        subject: dto.subject,
        body: dto.body,
        toEmail: dto.toEmail,
      },
    });
  }
}
