import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';

export type SaveRunInput = {
  clientId?: string;
  model?: string;
  parsed: Record<string, unknown>;
  metrics: Record<string, unknown>;
  risk: { tier: string; flagForManualReview: boolean; reasons: string[] };
  report: Record<string, unknown>;
  intelligence: Record<string, unknown>;
  recommendation: { decision: string; confidence: string; headline: string };
};

export type SaveRunResult = {
  runId: string;
  reportId: string;
  reviewTaskId?: string;
};

@Injectable()
export class RunsService {
  constructor(private readonly prisma: PrismaService) {}

  async save(input: SaveRunInput): Promise<SaveRunResult | null> {
    if (!this.prisma.enabled) return null;

    const runId = randomUUID();
    const reportId = randomUUID();

    await this.prisma.orchestrationRun.create({
      data: {
        id: runId,
        clientId: input.clientId,
        mode: 'ASSESSMENT',
        status: 'SUCCEEDED',
        model: input.model,
        completedAt: new Date(),
      },
    });

    await this.prisma.creditReport.create({
      data: {
        id: reportId,
        clientId: input.clientId,
        runId,
        report: {
          parsed: input.parsed,
          metrics: input.metrics,
          risk: input.risk,
          report: input.report,
          intelligence: input.intelligence,
          recommendation: input.recommendation,
        } as any,
      },
    });

    if (input.clientId) {
      await this.prisma.client.update({
        where: { id: input.clientId },
        data: { riskRating: input.risk.tier },
      });
    }

    let reviewTaskId: string | undefined;
    if (input.risk.flagForManualReview) {
      reviewTaskId = randomUUID();
      await this.prisma.reviewTask.create({
        data: {
          id: reviewTaskId,
          clientId: input.clientId,
          reportId,
          status: 'OPEN',
          reason: input.risk.reasons.join('; ') || 'Flagged by automated risk engine',
        },
      });
    }

    return { runId, reportId, reviewTaskId };
  }

  async getPortfolio(): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    const clients = await this.prisma.client.findMany({
      where: { isArchived: false },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        industry: true,
        riskRating: true,
        kycStatus: true,
        creditLimit: true,
        createdAt: true,
      },
    });
    const reports = await this.prisma.creditReport.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, clientId: true, report: true, createdAt: true },
    });
    const latestByClient = new Map<string, (typeof reports)[0]>();
    for (const r of reports) {
      if (r.clientId && !latestByClient.has(r.clientId)) latestByClient.set(r.clientId, r);
    }
    return clients.map((c) => ({ ...c, latestReport: latestByClient.get(c.id) ?? null }));
  }

  async getOpenReviews(): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.reviewTask.findMany({
      where: { status: { in: ['OPEN', 'IN_REVIEW'] } },
      orderBy: { createdAt: 'asc' },
      include: {
        report: { select: { id: true, report: true, createdAt: true, clientId: true } },
      },
    });
  }

  async updateReview(taskId: string, status: string, notes?: string): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    return this.prisma.reviewTask.update({
      where: { id: taskId },
      data: { status: status as any, notes, updatedAt: new Date() },
    });
  }

  async createReviewTask(clientId: string, reportId: string | undefined, reason: string): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    return this.prisma.reviewTask.create({
      data: {
        id: randomUUID(),
        clientId,
        reportId,
        status: 'OPEN',
        reason,
      },
    });
  }

  async getClientReports(clientId: string): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.creditReport.findMany({
      where: { clientId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, runId: true, report: true, createdAt: true },
    });
  }
}
