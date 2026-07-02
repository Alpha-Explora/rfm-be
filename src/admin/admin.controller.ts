import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put } from '@nestjs/common';
import { AdminService } from './admin.service';
import { AuthService } from '../auth/auth.service';

@Controller('api/admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly authService: AuthService,
  ) {}

  // Auth check — frontend calls this with the password to verify it's correct
  @Post('auth')
  @HttpCode(200)
  async auth(
    @Headers('x-admin-key') key: string,
    @Headers('authorization') authHeader: string,
  ) {
    await this.adminService.verifyAdminOrSuperadmin(key, authHeader);
    return { ok: true };
  }

  // Agent model config
  @Get('config')
  async getConfig(
    @Headers('x-admin-key') key: string,
    @Headers('authorization') authHeader: string,
  ) {
    await this.adminService.verifyAdminOrSuperadmin(key, authHeader);
    const configs = await this.adminService.getAgentConfigs();
    const models = this.adminService.getAvailableModels();
    const openCodeBaseUrl = this.adminService.getOpenCodeBaseUrl();
    return { configs, models, openCodeBaseUrl };
  }

  // Public endpoint — agents can read model config at startup without admin key
  @Get('config/public')
  async getPublicConfig() {
    const configs = await this.adminService.getAgentConfigs();
    return configs.reduce<Record<string, string>>((acc, c) => { acc[c.agentKey] = c.model; return acc; }, {});
  }

  @Put('config/opencode-url')
  async updateOpenCodeUrl(
    @Headers('x-admin-key') key: string,
    @Headers('authorization') authHeader: string,
    @Body() body: { url: string },
  ) {
    await this.adminService.verifyAdminOrSuperadmin(key, authHeader);
    await this.adminService.updateOpenCodeBaseUrl(body.url);
    return { ok: true };
  }

  @Put('config/:agentKey')
  async updateConfig(
    @Headers('x-admin-key') key: string,
    @Headers('authorization') authHeader: string,
    @Param('agentKey') agentKey: string,
    @Body() body: { model: string; updatedBy?: string },
  ) {
    await this.adminService.verifyAdminOrSuperadmin(key, authHeader);
    return this.adminService.updateAgentConfig(agentKey, body.model, body.updatedBy);
  }

  // Get all users and their token usage summary
  @Get('users')
  async getUsers(
    @Headers('x-admin-key') key: string,
    @Headers('authorization') authHeader: string,
  ) {
    await this.adminService.verifyAdminOrSuperadmin(key, authHeader);
    return this.adminService.getUsersWithUsage();
  }

  // Token usage
  @Get('token-usage')
  async getTokenUsage(
    @Headers('x-admin-key') key: string,
    @Headers('authorization') authHeader: string,
  ) {
    await this.adminService.verifyAdminOrSuperadmin(key, authHeader);
    return this.adminService.getTokenUsageStats();
  }

  @Post('token-usage')
  async logTokenUsage(
    @Headers('x-admin-key') key: string,
    @Headers('authorization') authHeader: string,
    @Body() body: {
      clientId?: string;
      clientName?: string;
      runMode: string;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      modelSnapshot?: Record<string, string>;
      success: boolean;
    },
  ) {
    let userId: string | undefined;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      const decodedUserId = this.authService.verifyToken(token);
      if (decodedUserId) {
        userId = decodedUserId;
      }
    }

    if (!userId) {
      this.adminService.verifyAdminKey(key);
    }

    return this.adminService.logTokenUsage({ ...body, userId });
  }
}
