import {
  Body, Controller, Get, Param, ParseUUIDPipe, Patch, Put, UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.interface';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Role } from '../database/entities/user.entity';
import { AdjustInventoryDto } from './dto/adjust-inventory.dto';
import { SetInventoryDto } from './dto/set-inventory.dto';
import { InventoryService } from './inventory.service';

@Controller('stores/:storeId/inventory')
@UseGuards(JwtAuthGuard, RolesGuard)
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.inventory.list(user, storeId);
  }

  @Put(':productId')
  @Roles(Role.MERCHANT_ADMIN)
  set(
    @CurrentUser() user: AuthUser,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: SetInventoryDto,
  ) {
    return this.inventory.set(user, storeId, productId, dto.quantity);
  }

  @Patch(':productId/adjust')
  @Roles(Role.MERCHANT_ADMIN)
  adjust(
    @CurrentUser() user: AuthUser,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: AdjustInventoryDto,
  ) {
        return this.inventory.adjust(user, storeId, productId, dto.delta);
  }
}