import { Body, Controller, Post } from '@nestjs/common';
import { DocumentsService, IncomingDocument } from './documents.service';

@Controller('api/documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  // Read uploaded documents in code and return the extracted financial fields.
  // No LLM, no database — pure parsing.
  @Post('extract')
  async extract(@Body() body: { documents?: IncomingDocument[] }) {
    return this.documents.extract(body?.documents ?? []);
  }
}
