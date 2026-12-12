import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Params } from 'nestjs-pino';

/**
 * pino log configuration. Redaction is mandatory (Playbook 2.2 #2):
 * tokens, cookies, authorization headers and phone numbers never reach the logs.
 */
export const loggerConfig: Params = {
  pinoHttp: {
    level: process.env.LOG_LEVEL ?? 'info',
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const existing = req.headers['x-request-id'];
      const id =
        typeof existing === 'string' && /^[\w-]{8,64}$/.test(existing) ? existing : randomUUID();
      res.setHeader('x-request-id', id);
      return id;
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-api-key"]',
        'res.headers["set-cookie"]',
        'req.body.password',
        'req.body.code',
        'req.body.otp',
        'req.body.refreshToken',
        'req.body.accessToken',
        'req.body.phone',
        '*.password',
        '*.refreshToken',
        '*.accessToken',
        '*.nid',
        '*.licenseNumber',
      ],
      censor: '[redacted]',
    },
    customProps: (req: IncomingMessage) => ({
      requestId: (req as IncomingMessage & { id?: string }).id,
    }),
    transport:
      process.env.NODE_ENV === 'development'
        ? { target: 'pino-pretty', options: { singleLine: true, colorize: true } }
        : undefined,
    autoLogging: {
      ignore: (req: IncomingMessage) => req.url === '/health' || req.url === '/ready',
    },
  },
};
