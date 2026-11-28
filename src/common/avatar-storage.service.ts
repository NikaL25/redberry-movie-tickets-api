import {
  Injectable,
  Logger,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { CloudinaryStorageService } from './cloudinary-storage.service';

export type UploadedAvatar = { buffer: Buffer; size: number };

@Injectable()
export class AvatarStorageService {
  private readonly logger = new Logger(AvatarStorageService.name);
  private readonly maxBytes = 3 * 1024 * 1024;

  constructor(
    private readonly config: ConfigService,
    private readonly cloudinary: CloudinaryStorageService,
  ) {}

  async save(file?: UploadedAvatar): Promise<string | undefined> {
    if (!file) return undefined;
    if (file.size > this.maxBytes) {
      throw new PayloadTooLargeException('Avatar must be 3 MB or smaller');
    }

    const type = this.detectImage(file.buffer);
    if (!type) {
      throw new UnprocessableEntityException({
        message: 'Validation failed',
        errors: { avatar: ['Please upload a valid jpg, png or WebP image.'] },
      });
    }

    const cloudName = this.config.get<string>('CLOUDINARY_CLOUD_NAME');
    const apiKey = this.config.get<string>('CLOUDINARY_API_KEY');
    const apiSecret = this.config.get<string>('CLOUDINARY_API_SECRET');

    if (cloudName && apiKey && apiSecret) {
      return this.cloudinary.save(file);
    }

    // Fallback to local storage for development when Cloudinary is not configured
    this.logger.warn(
      'Cloudinary not configured. Storing avatar locally. This will not persist on Render.',
    );
    const directory = resolve(process.env.UPLOAD_DIR ?? './uploads');
    await mkdir(directory, { recursive: true });
    const name = `${randomUUID()}.${type.extension}`;
    await writeFile(resolve(directory, name), file.buffer, { flag: 'wx' });
    return `${process.env.PUBLIC_API_URL ?? 'http://localhost:3000'}/uploads/${name}`;
  }

  async delete(imageUrl?: string): Promise<void> {
    if (!imageUrl) return;
    const cloudName = this.config.get<string>('CLOUDINARY_CLOUD_NAME');
    if (cloudName) {
      await this.cloudinary.delete(imageUrl);
    }
    // Local files are not deleted in fallback mode to avoid accidental data loss
  }

  private detectImage(buffer: Buffer): { extension: string } | null {
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { extension: 'jpg' };
    }
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      return { extension: 'png' };
    }
    if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
      return { extension: 'webp' };
    }
    return null;
  }
}

