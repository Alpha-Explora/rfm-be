import { Body, Controller, Get, Param, Patch, Post, Query, Headers, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { EmailsService, type CreateEmailDraftDto, type UpdateEmailDto } from './emails.service';
import { AuthService } from '../auth/auth.service';

@Controller()
export class EmailsController {
  constructor(
    private readonly emailsService: EmailsService,
    private readonly authService: AuthService,
  ) {}

  private getUserId(authHeader?: string): string | null {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.split(' ')[1];
    return this.authService.verifyToken(token);
  }

  private getRequiredUserId(authHeader?: string): string {
    const userId = this.getUserId(authHeader);
    if (!userId) throw new UnauthorizedException('Invalid or missing authentication token');
    return userId;
  }

  // Agent-facing: create a draft. Background agents may have no auth header
  // (consistent with the other client sub-resource endpoints).
  @Post('api/clients/:clientId/emails')
  async createDraft(
    @Param('clientId') clientId: string,
    @Body() body: CreateEmailDraftDto,
    @Headers('authorization') _authHeader?: string,
  ): Promise<unknown> {
    if (!body?.subject || !body?.body || !body?.purpose) {
      throw new BadRequestException('purpose, subject, and body are required');
    }
    return this.emailsService.createDraft(clientId, body);
  }

  @Get('api/clients/:clientId/emails')
  async listForClient(
    @Param('clientId') clientId: string,
    @Query('status') status?: string,
    @Headers('authorization') _authHeader?: string,
  ): Promise<unknown[]> {
    return this.emailsService.listForClient(clientId, status);
  }

  // Human review action (approve / edit / discard) — requires authentication.
  @Patch('api/emails/:id')
  async update(
    @Param('id') id: string,
    @Body() body: UpdateEmailDto,
    @Headers('authorization') authHeader?: string,
  ): Promise<unknown> {
    this.getRequiredUserId(authHeader);
    return this.emailsService.update(id, body);
  }
}
