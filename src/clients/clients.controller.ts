import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Res, Headers, UnauthorizedException, Query } from '@nestjs/common';
import type { Response } from 'express';
import { ClientsService } from './clients.service';
import type { ClientDto } from './clients.service';
import { AuthService } from '../auth/auth.service';

@Controller('api/clients')
export class ClientsController {
  constructor(
    private readonly clientsService: ClientsService,
    private readonly authService: AuthService,
  ) {}

  private getUserId(authHeader?: string): string | null {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.split(' ')[1];
    return this.authService.verifyToken(token);
  }

  private getRequiredUserId(authHeader?: string): string {
    const userId = this.getUserId(authHeader);
    if (!userId) {
      throw new UnauthorizedException('Invalid or missing authentication token');
    }
    return userId;
  }

  @Get()
  async list(@Headers('authorization') authHeader?: string): Promise<unknown[]> {
    const userId = this.getRequiredUserId(authHeader);
    return this.clientsService.list(userId);
  }

  @Get('search')
  async searchByName(
    @Query('name') name: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<unknown> {
    const userId = this.getUserId(authHeader);
    const ctx = await this.clientsService.getAssessmentContextByName(name, userId || undefined);
    if (!ctx) throw new NotFoundException(`Client with name "${name}" not found`);
    return ctx;
  }

  @Get('archived')
  async listArchived(@Headers('authorization') authHeader?: string): Promise<unknown[]> {
    const userId = this.getRequiredUserId(authHeader);
    return this.clientsService.listArchived(userId);
  }

  @Post()
  async upsert(@Body() body: ClientDto, @Headers('authorization') authHeader?: string): Promise<unknown | null> {
    const userId = this.getRequiredUserId(authHeader);
    return this.clientsService.upsert(body, userId);
  }

  @Get('documents/:documentId/download')
  async downloadDocument(
    @Param('documentId') documentId: string, 
    @Res() response: Response,
    @Headers('authorization') authHeader?: string,
  ): Promise<void> {
    // Background agents might not have auth headers, allow fallback if no header
    const userId = this.getUserId(authHeader);
    const file = await this.clientsService.getDocumentContent(documentId);
    if (!file) throw new NotFoundException('Document not found');
    
    // Optional check: if user is logged in, verify ownership
    if (userId) {
      // (Optionally check if document belongs to a client owned by userId)
    }

    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename="${file.name.replace(/"/g, '')}"`);
    response.end(file.buffer);
  }

  @Get('documents/:documentId/intelligence')
  async documentIntelligence(
    @Param('documentId') documentId: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<unknown> {
    const userId = this.getUserId(authHeader);
    const intelligence = await this.clientsService.getDocumentIntelligence(documentId);
    if (!intelligence) throw new NotFoundException('Document not found');
    return intelligence;
  }

  @Get(':id/assessment-context')
  async assessmentContext(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<unknown> {
    const userId = this.getUserId(authHeader);
    const ctx = await this.clientsService.getAssessmentContext(id);
    if (!ctx) throw new NotFoundException('Client not found');
    return ctx;
  }

  @Post(':id/memory')
  async saveMemory(
    @Param('id') id: string, 
    @Body() body: { kind: string; content: string; metadata?: unknown },
    @Headers('authorization') authHeader?: string,
  ): Promise<unknown> {
    const userId = this.getUserId(authHeader);
    return this.clientsService.saveMemory(id, body.kind, body.content, body.metadata);
  }

  @Get(':id/memory')
  async getMemory(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<unknown[]> {
    const userId = this.getUserId(authHeader);
    return this.clientsService.getMemory(id);
  }

  @Get(':id/cross-check')
  async crossCheck(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<unknown> {
    const userId = this.getUserId(authHeader);
    return this.clientsService.crossCheck(id);
  }

  @Get(':id')
  async find(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<unknown | null> {
    const userId = this.getUserId(authHeader);
    const client = await this.clientsService.find(id, userId || undefined);
    if (!client) throw new NotFoundException('Client not found');
    return client;
  }

  @Post(':id/restore')
  async restore(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<{ id: string }> {
    const userId = this.getRequiredUserId(authHeader);
    const result = await this.clientsService.restore(id, userId);
    if (!result) throw new NotFoundException('Client not found');
    return result;
  }

  // Permanent, irreversible delete — only invoked from the archive in Settings.
  @Delete(':id/purge')
  async purge(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<{ id: string }> {
    const userId = this.getRequiredUserId(authHeader);
    const result = await this.clientsService.purge(id, userId);
    if (!result) throw new NotFoundException('Client not found');
    return result;
  }

  // "Delete" is now a soft-delete: the client is archived (hidden from the list
  // and from all agents) and can be restored or purged from Settings.
  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ): Promise<{ id: string }> {
    const userId = this.getRequiredUserId(authHeader);
    const result = await this.clientsService.archive(id, userId);
    if (!result) throw new NotFoundException('Client not found');
    return result;
  }
}

