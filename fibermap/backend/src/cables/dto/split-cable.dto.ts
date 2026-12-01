import { Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsIn, IsLatitude, IsLongitude, IsNotEmpty, IsOptional, IsString, Matches, ValidateNested } from 'class-validator';

export class SlackAllocationDto {
  @IsString() @IsNotEmpty() slackId!: string;
  @IsString() @Matches(/^(?:0|[1-9]\d*)(?:\.\d{1,30})?$/) leftMeters!: string;
  @IsString() @Matches(/^(?:0|[1-9]\d*)(?:\.\d{1,30})?$/) expectedMeters!: string;
}

export class SplitCableDto {
  @Type(() => Number) @IsLatitude() latitude!: number;
  @Type(() => Number) @IsLongitude() longitude!: number;
  @IsOptional() @IsIn(['ODF', 'MANGA', 'NAP']) deviceType?: string;
  @IsOptional() @IsString() @IsNotEmpty() deviceId?: string;
  @IsOptional() @IsArray() @ArrayUnique((item: SlackAllocationDto) => item?.slackId) @ValidateNested({ each: true }) @Type(() => SlackAllocationDto) slackAllocations?: SlackAllocationDto[];
}
