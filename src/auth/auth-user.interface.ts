import { Role } from '../database/entities/user.entity';

export interface AuthUser {
  userId: string;
  merchantId: string;
  storeId: string | null;
  role: Role;
}