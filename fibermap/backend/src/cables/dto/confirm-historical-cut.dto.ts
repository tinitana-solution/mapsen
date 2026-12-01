import { IsNotEmpty, IsString } from 'class-validator';

export class ConfirmHistoricalCutDto {
  @IsString() @IsNotEmpty() leftCableId!: string;
  @IsString() @IsNotEmpty() rightCableId!: string;
}
