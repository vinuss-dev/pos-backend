import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsInt, IsOptional, IsUUID, Max, Min, ValidateNested,
} from 'class-validator';
import { PaymentOutcome } from '../../payments/payment-provider.interface';

export class SaleItemDto {
  @IsUUID()
  productId!: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  quantity!: number;
}

export class CreateSaleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items!: SaleItemDto[];

  // Only meaningful for the mock provider: lets Postman/tests force SUCCESS or FAILED
  @IsOptional()
  @IsEnum(PaymentOutcome)
  simulatePayment?: PaymentOutcome;
}