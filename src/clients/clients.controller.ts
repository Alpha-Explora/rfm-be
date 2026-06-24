import { Body, Controller, Get, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ClientsService } from './clients.service';
import type { ClientDto } from './clients.service';

@Controller('api/clients')
export class ClientsController {
  constructor(private readonly clientsService: ClientsService) {}

  @Get()
  async list(): Promise<unknown[]> {
    return this.clientsService.list();
  }

  @Post()
  async upsert(@Body() body: ClientDto): Promise<unknown | null> {
    return this.clientsService.upsert(body);
  }

  @Get('documents/:documentId/download')
  async downloadDocument(@Param('documentId') documentId: string, @Res() response: Response): Promise<void> {
    const file = await this.clientsService.getDocumentContent(documentId);
    if (!file) throw new NotFoundException('Document not found');
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename="${file.name.replace(/"/g, '')}"`);
    response.end(file.buffer);
  }

  @Get('documents/:documentId/intelligence')
  async documentIntelligence(@Param('documentId') documentId: string): Promise<unknown> {
    const intelligence = await this.clientsService.getDocumentIntelligence(documentId);
    if (!intelligence) throw new NotFoundException('Document not found');
    return intelligence;
  }

  @Get(':id')
  async find(@Param('id') id: string): Promise<unknown | null> {
    return this.clientsService.find(id);
  }
}
