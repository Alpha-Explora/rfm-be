import { Injectable, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class ConversationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, isArchived: boolean): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.conversation.findMany({
      where: { userId, isArchived },
      orderBy: { updatedAt: 'desc' },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          take: 1, // Only get the first message for snippet/preview
        },
      },
    });
  }

  async find(id: string, userId: string): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    const conversation = await this.prisma.conversation.findUnique({
      where: { id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!conversation) return null;
    if (conversation.userId !== userId) {
      throw new UnauthorizedException('Access denied');
    }
    return conversation;
  }

  async create(userId: string, clientId?: string, title?: string): Promise<unknown> {
    if (!this.prisma.enabled) {
      throw new UnauthorizedException('Database persistence is disabled');
    }
    return this.prisma.conversation.create({
      data: {
        userId,
        clientId,
        title: title || 'New RFM conversation',
      },
    });
  }

  async addMessage(
    conversationId: string,
    role: string,
    content: string,
    agent?: string,
    metadata?: any,
  ): Promise<unknown> {
    if (!this.prisma.enabled) {
      throw new UnauthorizedException('Database persistence is disabled');
    }
    
    // Auto-map string role to Prisma MessageRole enum
    let messageRole: any = 'USER';
    const upperRole = role.toUpperCase();
    if (upperRole === 'ASSISTANT' || upperRole === 'REPORT') {
      messageRole = 'ASSISTANT';
    } else if (upperRole === 'SYSTEM') {
      messageRole = 'SYSTEM';
    } else if (upperRole === 'AGENT' || upperRole === 'TRACE' || upperRole === 'STREAM') {
      messageRole = 'AGENT';
    }

    const message = await this.prisma.message.create({
      data: {
        conversationId,
        role: messageRole,
        content,
        agent,
        metadata: metadata || undefined,
      },
    });

    // Touch the conversation's updatedAt timestamp
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });

    return message;
  }

  async archive(id: string, userId: string, isArchived: boolean): Promise<unknown> {
    if (!this.prisma.enabled) return null;
    const conversation = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new NotFoundException('Conversation not found');
    if (conversation.userId !== userId) {
      throw new UnauthorizedException('Access denied');
    }

    return this.prisma.conversation.update({
      where: { id },
      data: { isArchived },
    });
  }

  async delete(id: string, userId: string): Promise<void> {
    if (!this.prisma.enabled) return;
    const conversation = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new NotFoundException('Conversation not found');
    if (conversation.userId !== userId) {
      throw new UnauthorizedException('Access denied');
    }
    await this.prisma.conversation.delete({ where: { id } });
  }
}
