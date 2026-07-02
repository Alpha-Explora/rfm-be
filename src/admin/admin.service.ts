import { Injectable, UnauthorizedException } from '@nestjs/common';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../database/prisma.service';
import { AuthService } from '../auth/auth.service';

const AGENT_CONFIGS: { agentKey: string; agentName: string; description: string }[] = [
  { agentKey: 'DIRECTOR_MODEL', agentName: 'director', description: 'Orchestrates the full credit workflow' },
  { agentKey: 'ANALYTICS_MODEL', agentName: 'analytics', description: 'Computes DTI, utilization, cash-flow metrics' },
  { agentKey: 'RISK_MODEL', agentName: 'risk', description: 'Classifies credit risk tier' },
  { agentKey: 'REPORTING_MODEL', agentName: 'reporting', description: 'Assembles the final credit report' },
  { agentKey: 'CREDIT_REVIEW_MODEL', agentName: 'credit-review', description: 'Handles manually flagged cases' },
  { agentKey: 'DOC_VERIFY_MODEL', agentName: 'document-verification', description: 'Checks documents for tampering / inconsistency' },
  { agentKey: 'FRAUD_MODEL', agentName: 'fraud-investigation', description: 'Cross-portfolio fraud investigation' },
  { agentKey: 'KYC_MODEL', agentName: 'kyc', description: 'KYC / AML screening' },
  { agentKey: 'PORTFOLIO_MODEL', agentName: 'portfolio-monitor', description: 'Autonomous portfolio health scan' },
];

export const AVAILABLE_MODELS = [
  { id: 'deepseek-v4-flash-free', label: 'DeepSeek V4 Flash (Free)', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', costTier: 'low', inputPer1M: 0.27, outputPer1M: 1.10 },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini', costTier: 'low', inputPer1M: 0.15, outputPer1M: 0.60 },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', costTier: 'low', inputPer1M: 0.075, outputPer1M: 0.30 },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', costTier: 'medium', inputPer1M: 0.80, outputPer1M: 4.00 },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', costTier: 'high', inputPer1M: 3.00, outputPer1M: 15.00 },
];

export const GO_MODELS = [
  { id: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'qwen3.7-max', label: 'Qwen 3.7 Max', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'qwen3.7-plus', label: 'Qwen 3.7 Plus', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'qwen3.6-plus', label: 'Qwen 3.6 Plus', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'kimi-k2.6', label: 'Kimi K2.6', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'glm-5.2', label: 'GLM 5.2', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'glm-5.1', label: 'GLM 5.1', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'mimo-v2.5-pro', label: 'MiMo V2.5 Pro', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'mimo-v2.5', label: 'MiMo V2.5', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'minimax-m3', label: 'MiniMax M3', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
  { id: 'minimax-m2.7', label: 'MiniMax M2.7', costTier: 'free', inputPer1M: 0, outputPer1M: 0 },
];

// Path to the rfm-agents .env file — written when admin saves model config
const AGENTS_ENV_PATH = join(process.cwd(), '..', 'rfm-agents', '.env');

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  async verifyAdminOrSuperadmin(key?: string, authHeader?: string) {
    const secret = process.env.ADMIN_SECRET;
    if (secret && key === secret) {
      return;
    }

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      const userId = this.authService.verifyToken(token);
      if (userId) {
        const user = await this.prisma.user.findUnique({ where: { id: userId } });
        if (user && user.role === 'superadmin') {
          return;
        }
      }
    }

    throw new UnauthorizedException('Access denied. Superadmin credentials required.');
  }

  verifyAdminKey(key: string | undefined) {
    const secret = process.env.ADMIN_SECRET;
    if (!secret || key !== secret) throw new UnauthorizedException('Invalid admin key');
  }

  // ── Agent Config ──────────────────────────────────────────────────────────

  async getAgentConfigs() {
    if (!this.prisma.enabled) {
      return AGENT_CONFIGS.map((c) => ({
        ...c,
        model: process.env[c.agentKey] ?? process.env.OPENCODE_MODEL ?? 'deepseek-v4-flash-free',
        enabled: true,
      }));
    }

    // Seed any missing rows on first read
    const existing = await this.prisma.agentConfig.findMany();
    const existingKeys = new Set(existing.map((r) => r.agentKey));
    const defaultModel = process.env.OPENCODE_MODEL ?? 'deepseek-v4-flash-free';

    const missing = AGENT_CONFIGS.filter((c) => !existingKeys.has(c.agentKey));
    if (missing.length) {
      await this.prisma.agentConfig.createMany({
        data: missing.map((c) => ({
          agentKey: c.agentKey,
          agentName: c.agentName,
          model: process.env[c.agentKey] ?? defaultModel,
        })),
      });
    }

    const rows = await this.prisma.agentConfig.findMany({ orderBy: { agentKey: 'asc' } });
    return AGENT_CONFIGS.map((meta) => {
      const row = rows.find((r) => r.agentKey === meta.agentKey);
      return { ...meta, model: row?.model ?? defaultModel, enabled: row?.enabled ?? true, updatedAt: row?.updatedAt };
    });
  }

  async updateAgentConfig(agentKey: string, model: string, updatedBy?: string) {
    if (!this.prisma.enabled) {
      this.writeEnvFile({ [agentKey]: model });
      return { agentKey, model };
    }

    const meta = AGENT_CONFIGS.find((c) => c.agentKey === agentKey);
    if (!meta) throw new Error(`Unknown agent key: ${agentKey}`);

    await this.prisma.agentConfig.upsert({
      where: { agentKey },
      create: { agentKey, agentName: meta.agentName, model, updatedBy },
      update: { model, updatedBy },
    });

    // Write all current models to the agents .env file
    const all = await this.getAgentConfigs();
    const overrides: Record<string, string> = {};
    for (const cfg of all) overrides[cfg.agentKey] = cfg.model;
    this.writeEnvFile(overrides);

    return { agentKey, model };
  }

  // ── Token Usage ──────────────────────────────────────────────────────────

  async logTokenUsage(data: {
    userId?: string;
    clientId?: string;
    clientName?: string;
    runMode: string;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    modelSnapshot?: Record<string, string>;
    success: boolean;
  }) {
    const totalTokens = data.inputTokens + data.outputTokens;
    const costUsd = this.estimateCost(data.inputTokens, data.outputTokens, data.modelSnapshot);

    if (!this.prisma.enabled) return { totalTokens, costUsd };

    return this.prisma.tokenUsageLog.create({
      data: {
        userId: data.userId,
        clientId: data.clientId,
        clientName: data.clientName,
        runMode: data.runMode,
        inputTokens: data.inputTokens,
        outputTokens: data.outputTokens,
        cachedTokens: data.cachedTokens,
        totalTokens,
        costUsd,
        modelSnapshot: data.modelSnapshot ?? {},
        success: data.success,
      },
    });
  }

  async getUsersWithUsage() {
    if (!this.prisma.enabled) return [];

    const users = await this.prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        tokenLogs: {
          select: {
            inputTokens: true,
            outputTokens: true,
            cachedTokens: true,
            totalTokens: true,
            costUsd: true,
            success: true,
            createdAt: true,
          }
        }
      }
    });

    return users.map(u => {
      const totals = u.tokenLogs.reduce((acc, log) => {
        acc.input += log.inputTokens;
        acc.output += log.outputTokens;
        acc.cached += log.cachedTokens;
        acc.total += log.totalTokens;
        acc.cost += log.costUsd;
        acc.runs += 1;
        return acc;
      }, { input: 0, output: 0, cached: 0, total: 0, cost: 0, runs: 0 });

      const sortedLogs = [...u.tokenLogs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const lastLog = sortedLogs[0];

      return {
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        createdAt: u.createdAt,
        totals,
        lastActiveAt: lastLog ? lastLog.createdAt : null,
      };
    });
  }

  async getTokenUsageStats() {
    if (!this.prisma.enabled) return { totals: null, byMode: [], recent: [] };

    const logs = await this.prisma.tokenUsageLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
    });

    const totals = logs.reduce(
      (acc, l) => ({
        inputTokens: acc.inputTokens + l.inputTokens,
        outputTokens: acc.outputTokens + l.outputTokens,
        cachedTokens: acc.cachedTokens + l.cachedTokens,
        totalTokens: acc.totalTokens + l.totalTokens,
        costUsd: acc.costUsd + l.costUsd,
        runCount: acc.runCount + 1,
      }),
      { inputTokens: 0, outputTokens: 0, cachedTokens: 0, totalTokens: 0, costUsd: 0, runCount: 0 },
    );

    const byMode = Object.entries(
      logs.reduce<Record<string, { totalTokens: number; costUsd: number; count: number }>>((acc, l) => {
        if (!acc[l.runMode]) acc[l.runMode] = { totalTokens: 0, costUsd: 0, count: 0 };
        acc[l.runMode].totalTokens += l.totalTokens;
        acc[l.runMode].costUsd += l.costUsd;
        acc[l.runMode].count += 1;
        return acc;
      }, {}),
    ).map(([mode, stats]) => ({ mode, ...stats }));

    return { totals, byMode, recent: logs.slice(0, 30) };
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  getAvailableModels() {
    const url = this.getOpenCodeBaseUrl();
    if (url.includes('/go')) {
      return GO_MODELS;
    }
    return AVAILABLE_MODELS;
  }

  getOpenCodeBaseUrl(): string {
    try {
      const content = readFileSync(AGENTS_ENV_PATH, 'utf-8');
      const match = content.match(/^#?\s*OPENCODE_BASE_URL=(.*)$/m);
      if (match) {
        return match[1].trim();
      }
    } catch {
      // Fallback
    }
    return process.env.OPENCODE_BASE_URL ?? 'https://opencode.ai/zen/v1';
  }

  async updateOpenCodeBaseUrl(url: string) {
    const isGo = url.includes('/go');
    
    // Write base URL and default model to env files
    const defaultModel = isGo ? 'deepseek-v4-flash' : 'deepseek-v4-flash-free';
    this.writeEnvFile({ 
      OPENCODE_BASE_URL: url,
      OPENCODE_MODEL: defaultModel,
    });

    // Update in database if prisma is enabled
    if (this.prisma.enabled) {
      const configs = await this.prisma.agentConfig.findMany();
      for (const config of configs) {
        let newModel = config.model;
        if (isGo) {
          // Zen -> Go mapping
          if (newModel === 'deepseek-v4-flash-free') {
            newModel = 'deepseek-v4-flash';
          } else if (!GO_MODELS.some(m => m.id === newModel)) {
            newModel = 'deepseek-v4-pro'; // fallback to deepseek-v4-pro on Go
          }
        } else {
          // Go -> Zen mapping
          if (newModel === 'deepseek-v4-flash') {
            newModel = 'deepseek-v4-flash-free';
          } else if (!AVAILABLE_MODELS.some(m => m.id === newModel)) {
            newModel = 'deepseek-v4-flash-free'; // fallback to free model on Zen
          }
        }

        if (newModel !== config.model) {
          await this.prisma.agentConfig.update({
            where: { agentKey: config.agentKey },
            data: { model: newModel },
          });
        }
      }

      // Also write all updated config models to env
      const all = await this.prisma.agentConfig.findMany();
      const overrides: Record<string, string> = {};
      for (const cfg of all) overrides[cfg.agentKey] = cfg.model;
      this.writeEnvFile(overrides);
    } else {
      // If prisma is not enabled, update env files directly
      const overrides: Record<string, string> = {};
      for (const config of AGENT_CONFIGS) {
        const envVal = process.env[config.agentKey];
        if (envVal) {
          let newModel = envVal;
          if (isGo) {
            if (newModel === 'deepseek-v4-flash-free') newModel = 'deepseek-v4-flash';
          } else {
            if (newModel === 'deepseek-v4-flash') newModel = 'deepseek-v4-flash-free';
          }
          overrides[config.agentKey] = newModel;
        }
      }
      this.writeEnvFile(overrides);
    }
  }

  private estimateCost(input: number, output: number, modelSnapshot?: Record<string, string>): number {
    // Use the director model as a proxy for cost estimation (primary model)
    const modelId = modelSnapshot?.DIRECTOR_MODEL ?? process.env.OPENCODE_MODEL ?? 'deepseek-v4-flash-free';
    const modelInfo = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!modelInfo) return 0;
    return (input / 1_000_000) * modelInfo.inputPer1M + (output / 1_000_000) * modelInfo.outputPer1M;
  }

  private writeEnvFileToPath(envPath: string, overrides: Record<string, string>) {
    try {
      let content = readFileSync(envPath, 'utf-8');
      for (const [key, value] of Object.entries(overrides)) {
        const lineRegex = new RegExp(`^#?\\s*${key}=.*$`, 'm');
        const newLine = `${key}=${value}`;
        if (lineRegex.test(content)) {
          content = content.replace(lineRegex, newLine);
        } else {
          content += `\n${newLine}`;
        }
      }
      writeFileSync(envPath, content, 'utf-8');
    } catch {
      // Non-fatal
    }
  }

  private writeEnvFile(overrides: Record<string, string>) {
    this.writeEnvFileToPath(AGENTS_ENV_PATH, overrides);
    
    const backendKeys = ['OPENCODE_BASE_URL', 'OPENCODE_MODEL'];
    const backendOverrides: Record<string, string> = {};
    for (const key of backendKeys) {
      if (overrides[key] !== undefined) {
        backendOverrides[key] = overrides[key];
      }
    }
    if (Object.keys(backendOverrides).length > 0) {
      const backendEnvPath = join(process.cwd(), '.env');
      this.writeEnvFileToPath(backendEnvPath, backendOverrides);
    }
  }
}
