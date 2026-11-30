import { IsNotEmpty, IsString } from 'class-validator';

export class CreateOrderedIntegrationDto {
  @IsString() @IsNotEmpty() deviceId!: string;
  @IsString() @IsNotEmpty() inputCableId!: string;
  @IsString() @IsNotEmpty() outputCableId!: string;
}
