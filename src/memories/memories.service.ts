import { Injectable, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class MemoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, agentName: string): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.agentMemory.findMany({
      where: { userId, agentName },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async upsert(
    userId: string,
    agentName: string,
    key: string,
    content: string,
    metadata?: any,
  ): Promise<unknown> {
    if (!this.prisma.enabled) {
      throw new UnauthorizedException('Database persistence is disabled');
    }

    return this.prisma.agentMemory.upsert({
      where: {
        userId_agentName_key: {
          userId,
          agentName,
          key,
        },
      },
      create: {
        userId,
        agentName,
        key,
        content,
        metadata,
      },
      update: {
        content,
        metadata,
      },
    });
  }

  async delete(userId: string, id: string): Promise<void> {
    if (!this.prisma.enabled) return;
    const memory = await this.prisma.agentMemory.findUnique({ where: { id } });
    if (!memory) throw new NotFoundException('Memory not found');
    if (memory.userId !== userId) {
      throw new UnauthorizedException('Access denied');
    }
    await this.prisma.agentMemory.delete({ where: { id } });
  }
}
