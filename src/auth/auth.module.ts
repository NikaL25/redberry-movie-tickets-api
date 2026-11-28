import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AvatarStorageService } from '../common/avatar-storage.service';
import { CloudinaryStorageService } from '../common/cloudinary-storage.service';
import { JwtAuthGuard, OptionalJwtAuthGuard } from '../common/jwt-auth.guard';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    AvatarStorageService,
    CloudinaryStorageService,
    JwtAuthGuard,
    OptionalJwtAuthGuard,
  ],
  exports: [AuthService, AvatarStorageService, CloudinaryStorageService, JwtAuthGuard, OptionalJwtAuthGuard],
})
export class AuthModule {}
