import { Body, Controller, Put, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { ProfileDto } from '../auth/auth.dto';
import { ProfileService } from './profile.service';
import type { UploadedAvatar } from '../common/avatar-storage.service';

@ApiTags('profile')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('profile')
export class ProfileController {
  constructor(private readonly profiles: ProfileService) {}

  @Put()
  @UseInterceptors(FileInterceptor('avatar', { limits: { fileSize: 3 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  async update(@CurrentUser() user: AuthenticatedUser, @Body() dto: ProfileDto, @Req() request: Request & { file?: UploadedAvatar }) {
    return { data: await this.profiles.update(user.id, dto, request.file) };
  }
}
