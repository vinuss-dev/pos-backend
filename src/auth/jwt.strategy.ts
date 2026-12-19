import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Role } from '../database/entities/user.entity';
import { AuthUser } from './auth-user.interface';

interface JwtPayload {
  sub: string;
  merchantId: string;
  storeId: string | null;
  role: Role;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  // Whatever we return here becomes request.user
  validate(payload: JwtPayload): AuthUser {
    return {
      userId: payload.sub,
      merchantId: payload.merchantId,
      storeId: payload.storeId,
      role: payload.role,
    };
  }
}