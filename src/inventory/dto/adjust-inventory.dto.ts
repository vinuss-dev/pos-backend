import { IsInt, NotEquals } from 'class-validator';

export class AdjustInventoryDto {
  @IsInt()
  @NotEquals(0)
  delta!: number; // positive = add stock, negative = remove stock
}