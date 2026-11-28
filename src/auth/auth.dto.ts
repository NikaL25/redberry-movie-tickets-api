import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'movie_fan' })
  @IsString()
  @Length(3, 40)
  @Matches(/^[a-zA-Z0-9_.-]+$/, { message: 'Username may contain letters, numbers, dot, dash, and underscore only' })
  username!: string;

  @ApiProperty({ example: 'fan@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @Length(8, 128)
  password!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @Length(8, 128)
  password_confirmation!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'fan@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty()
  @IsString()
  @Length(1, 128)
  password!: string;
}

export class ProfileDto {
  @ApiProperty({ minLength: 3, maxLength: 50 })
  @IsString()
  @Length(3, 50)
  fullName!: string;

  @ApiProperty({ example: '555123456' })
  @IsString()
  @Matches(/^5\d{8}$/, { message: 'Georgian mobile numbers must contain 9 digits and start with 5' })
  mobileNumber!: string;

  @ApiProperty({ example: '1998-04-21' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateOfBirth!: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  preferredVenueId?: number;
}
