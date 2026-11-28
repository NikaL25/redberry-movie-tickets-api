import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AvatarStorageService } from '../common/avatar-storage.service';
import type { UploadedAvatar } from '../common/avatar-storage.service';
import { ageAt, localDateString } from '../common/time';
import { userView } from '../common/views';
import { ProfileDto } from '../auth/auth.dto';

const userInclude = { preferredVenue: { include: { formats: { include: { format: true } } } } } as const;

@Injectable()
export class ProfileService {
  constructor(private readonly prisma: PrismaService, private readonly avatars: AvatarStorageService) {}

  async update(userId: number, dto: ProfileDto, file?: UploadedAvatar) {
    const birthDate = new Date(`${dto.dateOfBirth}T00:00:00.000Z`);
    if (Number.isNaN(birthDate.getTime()) || birthDate.toISOString().slice(0, 10) !== dto.dateOfBirth || dto.dateOfBirth > localDateString()) {
      throw this.validation('dateOfBirth', 'Please enter a valid date of birth');
    }
    if (ageAt(birthDate) < 12) throw this.validation('dateOfBirth', 'You must be at least 12 years old to create an account');
    const preferredVenueId = dto.preferredVenueId;
    if (preferredVenueId !== undefined && (!Number.isInteger(preferredVenueId) || preferredVenueId < 1 || !(await this.prisma.venue.findUnique({ where: { id: preferredVenueId }, select: { id: true } })))) {
      throw this.validation('preferredVenueId', 'Choose a valid venue');
    }
    const avatarUrl = await this.avatars.save(file);
    try {
      const user = await this.prisma.user.update({
        where: { id: userId },
        data: {
          fullName: dto.fullName.trim(),
          mobileNumber: dto.mobileNumber,
          dateOfBirth: birthDate,
          preferredVenueId: preferredVenueId ?? null,
          ...(avatarUrl ? { avatarUrl } : {}),
        },
        include: userInclude,
      });
      return userView(user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Account not found');
      }
      throw error;
    }
  }

  private validation(field: string, message: string) {
    return new UnprocessableEntityException({ message: 'Validation failed', errors: { [field]: [message] } });
  }
}
