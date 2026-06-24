import {
  Controller,
  Post,
  UploadedFile,
  UseInterceptors,
  Body,
  Req,
  Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { AssessmentService } from './assessment.service';
import { PipelineResult } from '../agents/agent';
import * as path from 'path';
import * as os from 'os';
import type { Request, Response } from 'express';

@Controller('api/assessment')
export class AssessmentController {
  constructor(private readonly assessmentService: AssessmentService) {}

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: os.tmpdir(),
        filename: (_req, file, cb) => {
          const ext = path.extname(file.originalname);
          cb(null, `rfm-upload-${Date.now()}${ext}`);
        },
      }),
    }),
  )
  async upload(@UploadedFile() file?: Record<string, unknown> & { path: string }): Promise<PipelineResult> {
    if (!file) {
      return { success: false, error: 'No file uploaded' };
    }
    return this.assessmentService.processFile(file.path);
  }

  @Post('evaluate')
  async evaluate(@Body() body: Record<string, unknown>): Promise<PipelineResult> {
    const rawData = typeof body.data === 'string' ? body.data : JSON.stringify(body);
    return this.assessmentService.processRawData(rawData);
  }

  @Post('chat')
  async chat(@Body() body: Record<string, unknown>, @Req() request: Request, @Res() response: Response): Promise<void> {
    response.setHeader('Content-Type', 'application/x-ndjson');
    response.setHeader('Cache-Control', 'no-cache');
    response.setHeader('X-Accel-Buffering', 'no');

    // Cancel server-side work when the client disconnects (e.g. the Stop button
    // aborts the fetch). `close` also fires on normal completion, so the `finished`
    // guard prevents a no-op abort after the run already returned.
    const controller = new AbortController();
    let finished = false;
    const onClose = () => { if (!finished) controller.abort(); };
    request.on('close', onClose);

    const safeEmit = (event: Record<string, unknown>) => {
      if (response.writableEnded || controller.signal.aborted) return;
      try {
        response.write(`${JSON.stringify(event)}\n`);
      } catch {
        /* socket already closed */
      }
    };

    try {
      await this.assessmentService.streamChat(body, safeEmit, controller.signal);
    } finally {
      finished = true;
      request.off('close', onClose);
      if (!response.writableEnded) response.end();
    }
  }
}
