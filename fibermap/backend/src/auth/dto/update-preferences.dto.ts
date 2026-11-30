import { IsBoolean, IsIn, IsOptional } from 'class-validator';

const BASE_MAP_IDS = ['openstreetmap', 'openfreemap-bright', 'openfreemap-dark', 'esri-satellite'] as const;

export class UpdatePreferencesDto {
  @IsOptional() @IsBoolean() showLegend?: boolean;
  @IsOptional() @IsBoolean() showImportedPoles?: boolean;
  @IsOptional() @IsBoolean() confirmDestructiveActions?: boolean;
  @IsOptional() @IsIn(BASE_MAP_IDS) defaultBaseMap?: (typeof BASE_MAP_IDS)[number];
}
