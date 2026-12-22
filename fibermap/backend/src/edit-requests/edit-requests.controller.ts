import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { EditRequestsService } from './edit-requests.service.js';

const trimText = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

export class CreateEditRequestDto {
  @Transform(trimText)
  @IsString()
  @IsNotEmpty({ message: 'Indica el motivo de la petición.' })
  @MaxLength(500, { message: 'El motivo admite hasta 500 caracteres.' })
  reason: string;
}

export class ReviewEditRequestDto {
  @IsIn(['APPROVED', 'REJECTED'], { message: 'Elige aprobar o rechazar la petición.' })
  status: 'APPROVED' | 'REJECTED';

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(500, { message: 'La respuesta admite hasta 500 caracteres.' })
  response?: string;

  @ValidateIf(o => o.status === 'APPROVED')
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ArrayUnique()
  @IsIn(['network.create', 'network.update', 'network.delete', 'customers.create', 'customers.update', 'customers.delete'], { each: true })
  scopes?: string[];

  @ValidateIf(o => o.status === 'APPROVED')
  @IsInt()
  @Min(1)
  @Max(10080)
  durationMinutes?: number;
}

@Controller('edit-requests')
export class EditRequestsController {
  constructor(private readonly requests: EditRequestsService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.requests.list(user.id);
  }

  @Roles('VIEWER', 'OPERATOR')
  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateEditRequestDto) {
    return this.requests.create(user.id, dto.reason);
  }

  @Roles('ADMIN')
  @Patch(':id')
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewEditRequestDto,
  ) {
    return this.requests.review(user.id, id, dto);
  }

  @Roles('ADMIN')
  @Post(':id/revoke')
  revoke(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.requests.revoke(user.id, id);
  }
}
