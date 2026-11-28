import {
  Injectable,
  Logger,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, UploadApiResponse, UploadApiErrorResponse } from 'cloudinary';
import { Readable } from 'node:stream';

export type UploadedAvatar = { buffer: Buffer; size: number };

const MAX_BYTES = 3 * 1024 * 1024; // 3 MB
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const FOLDER = 'kino-xii/avatars';

@Injectable()
export class CloudinaryStorageService {
  private readonly logger = new Logger(CloudinaryStorageService.name);

  constructor(private readonly config: ConfigService) {
    const cloudName = this.config.get<string>('CLOUDINARY_CLOUD_NAME');
    const apiKey = this.config.get<string>('CLOUDINARY_API_KEY');
    const apiSecret = this.config.get<string>('CLOUDINARY_API_SECRET');

    if (!cloudName || !apiKey || !apiSecret) {
      this.logger.warn(
        'Cloudinary credentials not fully configured. Avatar uploads will fail until CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET are set.',
      );
    }

    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
  }

  async save(file?: UploadedAvatar): Promise<string | undefined> {
    if (!file) return undefined;
    if (file.size > MAX_BYTES) {
      throw new PayloadTooLargeException('Avatar must be 3 MB or smaller');
    }

    const type = this.detectImage(file.buffer);
    if (!type) {
      throw new UnprocessableEntityException({
        message: 'Validation failed',
        errors: { avatar: ['Please upload a valid jpg, png or WebP image.'] },
      });
    }

    try {
      const result = await this.uploadStream(file.buffer, type.extension);
      return result.secure_url;
    } catch (error) {
      this.logger.error('Cloudinary upload failed', error instanceof Error ? error.stack : String(error));
      throw new UnprocessableEntityException({
        message: 'Avatar upload failed',
        errors: { avatar: ['Unable to upload image. Please try again.'] },
      });
    }
  }

  async delete(imageUrl?: string): Promise<void> {
    if (!imageUrl) return;
    try {
      const publicId = this.extractPublicId(imageUrl);
      if (publicId) {
        await cloudinary.uploader.destroy(publicId);
        this.logger.log(`Deleted Cloudinary asset: ${publicId}`);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to delete Cloudinary asset ${imageUrl}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private uploadStream(buffer: Buffer, extension: string): Promise<UploadApiResponse> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: FOLDER,
          resource_type: 'image',
          format: extension,
          transformation: [
            { width: 400, height: 400, crop: 'fill', gravity: 'faces', quality: 'auto' },
          ],
        },
        (error: UploadApiErrorResponse | undefined, result: UploadApiResponse | undefined) => {
          if (error || !result) {
            reject(error ?? new Error('Cloudinary upload returned no result'));
          } else {
            resolve(result);
          }
        },
      );
      const stream = Readable.from(buffer);
      stream.pipe(uploadStream);
    });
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

  private extractPublicId(imageUrl: string): string | null {
    try {
      const url = new URL(imageUrl);
      const pathParts = url.pathname.split('/');
      const folderIndex = pathParts.indexOf(FOLDER.split('/')[0]);
      if (folderIndex === -1) return null;
      const fileWithExt = pathParts.slice(folderIndex + 1).join('/');
      const publicId = fileWithExt.replace(/\.[^/.]+$/, '');
      return `${FOLDER}/${publicId}`;
    } catch {
      return null;
    }
  }
}
