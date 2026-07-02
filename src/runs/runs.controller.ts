import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { RunsService } from './runs.service';
import type { SaveRunInput } from './runs.service';

@Controller('api/runs')
export class RunsController {
  constructor(private readonly runsService: RunsService) {}

  @Post()
  async save(@Body() body: SaveRunInput) {
    return this.runsService.save(body);
  }

  @Get('portfolio')
  async portfolio() {
    return this.runsService.getPortfolio();
  }

  @Get('reviews')
  async openReviews() {
    return this.runsService.getOpenReviews();
  }

  @Post('reviews')
  async createReview(@Body() body: { clientId: string; reportId?: string; reason: string }) {
    return this.runsService.createReviewTask(body.clientId, body.reportId, body.reason);
  }

  @Patch('reviews/:taskId')
  async updateReview(@Param('taskId') taskId: string, @Body() body: { status: string; notes?: string }) {
    return this.runsService.updateReview(taskId, body.status, body.notes);
  }

  @Get('clients/:clientId/reports')
  async clientReports(@Param('clientId') clientId: string) {
    return this.runsService.getClientReports(clientId);
  }
}
