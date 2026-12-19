import { IsInt, Min } from 'class-validator';

export class SetInventoryDto {
  @IsInt()
  @Min(0)
  quantity!: number;
}