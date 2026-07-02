import { Body, Controller, Delete, Get, Param, Post, Query, Headers, UnauthorizedException } from '@nestjs/common';
import { MemoriesService } from './memories.service';
import { AuthService } from '../auth/auth.service';

@Controller('api/memories')
export class MemoriesController {
  constructor(
    private readonly memoriesService: MemoriesService,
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

  @Get('agents/:agentName')
  async list(
    @Param('agentName') agentName: string,
    @Query('userId') queryUserId?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const userId = queryUserId || this.getRequiredUserId(authHeader);
    return this.memoriesService.list(userId, agentName);
  }

  @Post('agents/:agentName')
  async upsert(
    @Param('agentName') agentName: string,
    @Body() body: { key: string; content: string; metadata?: any; userId?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const userId = body.userId || this.getRequiredUserId(authHeader);
    const { key, content, metadata } = body;
    if (!key || !content) {
      throw new UnauthorizedException('Key and content are required');
    }
    return this.memoriesService.upsert(userId, agentName, key, content, metadata);
  }

  @Delete(':id')
  async delete(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const userId = this.getRequiredUserId(authHeader);
    await this.memoriesService.delete(userId, id);
    return { success: true };
  }
}
