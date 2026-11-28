import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { AuthenticatedUser } from './current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

type JwtClaims = { sub?: number | string; email?: string; jti?: string; exp?: number };

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
    if (!token) throw new UnauthorizedException('Authentication required');
    try {
      const claims = await this.jwt.verifyAsync<JwtClaims>(token);
      const id = Number(claims.sub);
      if (!Number.isInteger(id) || id <= 0 || !claims.email || !claims.jti) throw new Error('Invalid claims');
      const session = await this.prisma.authSession.findFirst({
        where: { id: claims.jti, userId: id, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (!session) throw new Error('Session has expired or was revoked');
      request.user = { id, email: claims.email, sessionId: session.id };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}

@Injectable()
export class OptionalJwtAuthGuard extends JwtAuthGuard {
  constructor(jwt: JwtService, prisma: PrismaService) { super(jwt, prisma); }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    if (!request.headers.authorization) return true;
    try {
      return await super.canActivate(context);
    } catch {
      request.user = undefined;
      return true;
    }
  }
}
