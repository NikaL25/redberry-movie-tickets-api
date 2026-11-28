import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsString, Max, Min, ValidateNested } from 'class-validator';

export class HoldSeatDto {
  @ApiProperty({ example: 12 })
  @IsInt()
  @Min(1)
  seatId!: number;

  @ApiProperty({ enum: ['adult', 'child', 'student'] })
  @IsIn(['adult', 'child', 'student'])
  ticketType!: 'adult' | 'child' | 'student';
}

export class CreateHoldDto {
  @ApiProperty({ type: [HoldSeatDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => HoldSeatDto)
  seats!: HoldSeatDto[];
}

export class CheckoutDto {
  @ApiProperty({ format: 'uuid' })
  @IsString()
  holdId!: string;

  @ApiProperty({ example: 'Alex Doe' })
  @IsString()
  fullName!: string;

  @ApiProperty({ example: 'alex@example.com' })
  @IsString()
  email!: string;

  @ApiProperty({ example: '555123456' })
  @IsString()
  mobileNumber!: string;

  @ApiProperty({ example: '4242424242424242' })
  @IsString()
  cardNumber!: string;

  @ApiProperty({ example: '12/30' })
  @IsString()
  expiry!: string;

  @ApiProperty({ example: '123' })
  @IsString()
  cvv!: string;
}
