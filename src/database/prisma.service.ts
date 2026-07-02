import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  enabled = Boolean(process.env.DATABASE_URL);

  constructor() {
    super({
      datasources: process.env.DATABASE_URL
        ? { db: { url: process.env.DATABASE_URL } }
        : undefined,
    });
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) {
      this.logger.warn('DATABASE_URL is not set. Persistence is disabled; using in-memory/browser state only.');
      return;
    }
    try {
      await this.$connect();
      this.logger.log('Database persistence connected.');
    } catch (err) {
      this.logger.error(`Database connection failed: ${err instanceof Error ? err.message : String(err)}`);
      this.enabled = false;
      this.logger.warn('Database persistence disabled for this session.');
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.enabled) await this.$disconnect();
  }
}
