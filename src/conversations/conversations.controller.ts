import { Body, Controller, Delete, Get, Param, Patch, Post, Headers, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { ConversationsService } from './conversations.service';
import { AuthService } from '../auth/auth.service';

@Controller('api/conversations')
export class ConversationsController {
  constructor(
    private readonly conversationsService: ConversationsService,
    private readonly authService: AuthService,
  ) {}

  private getRequiredUserId(authHeader?: string): string {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('No authorization token provided');
    }
    const token = authHeader.split(' ')[1];
    const userId = this.authService.verifyToken(token);
    if (!userId) {
      throw new UnauthorizedException('Invalid or expired token');
    }
    return userId;
  }

  @Get()
  async listActive(@Headers('authorization') authHeader?: string) {
    const userId = this.getRequiredUserId(authHeader);
    return this.conversationsService.list(userId, false);
  }

  @Get('archived')
  async listArchived(@Headers('authorization') authHeader?: string) {
    const userId = this.getRequiredUserId(authHeader);
    return this.conversationsService.list(userId, true);
  }

  @Get(':id')
  async find(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const userId = this.getRequiredUserId(authHeader);
    const conversation = await this.conversationsService.find(id, userId);
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }

  @Post()
  async create(
    @Body() body: { clientId?: string; title?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const userId = this.getRequiredUserId(authHeader);
    return this.conversationsService.create(userId, body.clientId, body.title);
  }

  @Post(':id/messages')
  async addMessage(
    @Param('id') id: string,
    @Body() body: { role: string; content: string; agent?: string; metadata?: any },
    @Headers('authorization') authHeader?: string,
  ) {
    const userId = this.getRequiredUserId(authHeader);
    // Double check ownership
    const conversation = await this.conversationsService.find(id, userId);
    if (!conversation) throw new NotFoundException('Conversation not found');
    
    return this.conversationsService.addMessage(
      id,
      body.role,
      body.content,
      body.agent,
      body.metadata,
    );
  }

  @Patch(':id/archive')
  async archive(
    @Param('id') id: string,
    @Body() body: { archived: boolean },
    @Headers('authorization') authHeader?: string,
  ) {
    const userId = this.getRequiredUserId(authHeader);
    return this.conversationsService.archive(id, userId, body.archived);
  }

  @Delete(':id')
  async delete(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const userId = this.getRequiredUserId(authHeader);
    await this.conversationsService.delete(id, userId);
    return { success: true };
  }
}
