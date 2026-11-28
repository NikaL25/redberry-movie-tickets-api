import {
  ConflictException,
  Injectable,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AvatarStorageService } from '../common/avatar-storage.service';
import type { UploadedAvatar } from '../common/avatar-storage.service';
import { userView } from '../common/views';
import { LoginDto, RegisterDto } from './auth.dto';

const userInclude = { preferredVenue: { include: { formats: { include: { format: true } } } } } as const;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly avatars: AvatarStorageService,
  ) {}

  async register(dto: RegisterDto, file?: UploadedAvatar) {
    if (dto.password !== dto.password_confirmation) {
      throw new UnprocessableEntityException({
        message: 'Validation failed',
        errors: { password_confirmation: ['Passwords do not match'] },
      });
    }
    const email = dto.email.trim().toLowerCase();
    const username = dto.username.trim();
    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ email }, { username: { equals: username, mode: 'insensitive' } }] },
      select: { email: true, username: true },
    });
    if (existing) {
      const field = existing.email === email ? 'email' : 'username';
      throw new UnprocessableEntityException({
        message: 'Validation failed',
        errors: { [field]: [`This ${field} is already in use`] },
      });
    }

    const avatarUrl = await this.avatars.save(file);
    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    try {
      const user = await this.prisma.user.create({
        data: { username, email, passwordHash, avatarUrl },
        include: userInclude,
      });
      return this.authEnvelope(user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An account with those credentials already exists');
      }
      throw error;
    }
  }

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: userInclude,
    });
    const hash = user?.passwordHash ?? await argon2.hash('invalid-user-password-placeholder', {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    const valid = await argon2.verify(hash, dto.password).catch(() => false);
    if (!user || !valid) throw new UnauthorizedException('Email or password is incorrect');
    return this.authEnvelope(user);
  }

  async currentUser(id: number) {
    const user = await this.prisma.user.findUnique({ where: { id }, include: userInclude });
    if (!user) throw new UnauthorizedException('Account no longer exists');
    return userView(user);
  }

  async logout(userId: number, sessionId: string) {
    await this.prisma.authSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { loggedOut: true };
  }

  private async authEnvelope(user: Prisma.UserGetPayload<{ include: typeof userInclude }>) {
    const expiresIn = this.config.get<string>('JWT_EXPIRES_IN', '1h');
    const sessionId = randomUUID();
    const multiplier = expiresIn.endsWith('d') ? 86_400_000 : expiresIn.endsWith('h') ? 3_600_000 : expiresIn.endsWith('m') ? 60_000 : 1000;
    const amount = Number.parseInt(expiresIn, 10);
    if (!Number.isFinite(amount) || amount < 1) throw new Error('JWT_EXPIRES_IN must be a positive duration such as 1h');
    await this.prisma.authSession.create({ data: { id: sessionId, userId: user.id, expiresAt: new Date(Date.now() + amount * multiplier) } });
    const token = await this.jwt.signAsync({ sub: user.id, email: user.email, jti: sessionId }, { expiresIn: expiresIn as `${number}${'s' | 'm' | 'h' | 'd'}` });
    return { user: userView(user), token };
  }
}
