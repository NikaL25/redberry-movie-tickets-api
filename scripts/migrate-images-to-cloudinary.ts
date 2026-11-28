/**
 * Migration script: Move existing local avatar uploads to Cloudinary.
 *
 * Usage:
 *   npx ts-node --transpile-only scripts/migrate-images-to-cloudinary.ts
 *
 * Prerequisites:
 *   - CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET set in .env
 *   - DATABASE_URL pointing to the target database
 *   - Run `npm run db:generate` first
 *
 * SAFETY: Does NOT delete local files, does NOT overwrite unrelated DB fields,
 * idempotent (safe to re-run).
 */

import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import { readdir, stat, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const UPLOAD_DIR = process.env.UPLOAD_DIR ?? './uploads';
const FOLDER = 'kino-xii/avatars';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required');
}

const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
const apiKey = process.env.CLOUDINARY_API_KEY;
const apiSecret = process.env.CLOUDINARY_API_SECRET;

if (!cloudName || !apiKey || !apiSecret) {
  throw new Error(
    'CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET are required',
  );
}

cloudinary.config({
  cloud_name: cloudName,
  api_key: apiKey,
  api_secret: apiSecret,
  secure: true,
});

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function isImageFile(filename: string): boolean {
  const ext = filename.toLowerCase().substring(filename.lastIndexOf('.'));
  return IMAGE_EXTENSIONS.has(ext);
}

async function listImageFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      const subFiles = await listImageFiles(fullPath);
      results.push(...subFiles);
    } else if (entry.isFile() && isImageFile(entry.name)) {
      results.push(fullPath);
    }
  }

  return results;
}

function extractFilenameFromUrl(url: string): string | null {
  try {
    const urlObj = new URL(url);
    const pathParts = urlObj.pathname.split('/');
    return pathParts[pathParts.length - 1] || null;
  } catch {
    return null;
  }
}

async function main() {
  console.log('=== Cloudinary Image Migration ===');
  console.log(`Upload directory: ${UPLOAD_DIR}`);
  console.log(`Cloudinary folder: ${FOLDER}`);
  console.log('');

  const imageFiles = await listImageFiles(UPLOAD_DIR);
  console.log(`Found ${imageFiles.length} image file(s).`);
  console.log('');

  if (imageFiles.length === 0) {
    console.log('No images to migrate. Exiting.');
    await prisma.$disconnect();
    return;
  }

  console.log('Fetching users with avatarUrl from database...');
  const users = await prisma.user.findMany({
    where: { avatarUrl: { not: null } },
    select: { id: true, username: true, avatarUrl: true },
  });
  console.log(`Found ${users.length} user(s) with avatarUrl.`);

  const filenameToUser = new Map<string, { id: number; username: string; avatarUrl: string }>();
  for (const user of users) {
    const filename = extractFilenameFromUrl(user.avatarUrl);
    if (filename) {
      filenameToUser.set(filename, user);
    }
  }

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  let updated = 0;

  for (const filePath of imageFiles) {
    const filename = filePath.split(/[/\\]/).pop() ?? '';
    console.log(`Processing: ${filename}`);

    const user = filenameToUser.get(filename);
    if (user && user.avatarUrl.includes('cloudinary.com')) {
      console.log(`  SKIP: Already on Cloudinary`);
      skipped++;
      continue;
    }

    const result = await uploadToCloudinary(filePath);
    if (!result) {
      failed++;
      continue;
    }

    uploaded++;

    if (user) {
      try {
        await prisma.user.update({
          where: { id: user.id },
          data: { avatarUrl: result.url },
        });
        console.log(`  OK: Updated user ${user.username} (id=${user.id})`);
        updated++;
      } catch (error) {
        console.error(`  DB UPDATE FAILED for user ${user.username}: ${error instanceof Error ? error.message : String(error)}`);
        failed++;
      }
    } else {
      console.log(`  OK: Uploaded to Cloudinary (no matching user record)`);
    }
  }

  console.log('');
  console.log('=== Migration Summary ===');
  console.log(`Images found:     ${imageFiles.length}`);
  console.log(`Uploaded:         ${uploaded}`);
  console.log(`Skipped:          ${skipped}`);
  console.log(`Database updated: ${updated}`);
  console.log(`Failed:           ${failed}`);

  await prisma.$disconnect();
}

main().catch((error) => {
  console.error('Migration failed:', error);
  process.exitCode = 1;
});
