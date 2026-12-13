import * as crypto from 'node:crypto';
import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../../common/config/env.schema';
import { MetricsService } from './metrics.service';

function isInternalNetworkIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  const ip = rawIp.replace(/^::ffff:/, '').trim();
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const parts = ip.split('.');
  if (parts.length === 4) {
    const first = Number(parts[0]);
    const second = Number(parts[1]);
    if (first === 172 && second >= 16 && second <= 31) return true;
  }
  return ip.startsWith('fc') || ip.startsWith('fd');
}

function timingSafeMatch(expected: string, candidate: string | undefined): boolean {
  if (!candidate) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(candidate);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

@ApiTags('Observability')
@Controller('metrics')
export class MetricsController {
  constructor(
    @Inject(MetricsService) private readonly metricsService: MetricsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Prometheus metrics scrape endpoint (internal/token ACL)' })
  @ApiResponse({ status: 200, description: 'Prometheus plain text exposition format' })
  async scrapeMetrics(@Req() req: FastifyRequest, @Res() res: FastifyReply) {
    const configuredToken = process.env.METRICS_TOKEN || env.METRICS_TOKEN;
    if (configuredToken) {
      const authHeader = req.headers.authorization;
      const bearerToken =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : undefined;
      const headerToken =
        typeof req.headers['x-metrics-token'] === 'string'
          ? req.headers['x-metrics-token'].trim()
          : undefined;
      if (
        !timingSafeMatch(configuredToken, bearerToken) &&
        !timingSafeMatch(configuredToken, headerToken)
      ) {
        throw new ForbiddenException('Valid metrics scrape token required');
      }
    } else if (!isInternalNetworkIp(req.ip)) {
      throw new ForbiddenException(
        'Metrics endpoint restricted to internal loopback/private network scrapers',
      );
    }

    const metrics = await this.metricsService.getMetrics();
    res.header('Content-Type', this.metricsService.getContentType());
    return res.send(metrics);
  }
}
