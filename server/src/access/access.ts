import {
  Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, HttpException, Injectable, Post, Req, Res, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { ROLE, Role } from '../../../shared/domain';
import { Db } from '../common/db';
import { Dto, read } from '../common/util';

// Блок «Доступ и роли»: учётные записи, права, журнал входов и просмотров паспортных данных.

export interface CurrentUser { id: number; name: string; login: string; role: Role }
export type AuthRequest = Request & { user: CurrentUser };

export const Roles = (...roles: Role[]) => SetMetadata('roles', roles);
export const Public = () => SetMetadata('public', true);

const COOKIE = 'hotel_session';
const HOURS = 12; // одна смена
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const token = (req: Request) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

export function hashPassword(password: string, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}
const DUMMY = hashPassword('нет такого пользователя');
function samePassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hash, 'hex'));
}

@Injectable()
export class Access {
  private failures = new Map<string, { count: number; until: number }>();
  constructor(private db: Db) {}

  log(who: string, action: string, detail?: string) {
    return this.db.accessLog.create({ data: { who, action, detail } });
  }

  async login(login: string, password: string) {
    const f = this.failures.get(login);
    if (f && f.count >= 5 && f.until > Date.now()) throw new HttpException('Слишком много попыток. Подождите минуту', 429);
    const user = await this.db.user.findUnique({ where: { login } });
    if (!samePassword(password, user?.password ?? DUMMY) || !user) {
      if (this.failures.size > 1000) this.failures.clear();
      this.failures.set(login, { count: f && f.until > Date.now() ? f.count + 1 : 1, until: Date.now() + 60_000 });
      await this.log(login, 'неудачный вход');
      throw new UnauthorizedException('Неверный логин или пароль');
    }
    this.failures.delete(login);
    const t = randomBytes(32).toString('hex');
    await this.db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.db.session.create({ data: { hash: sha(t), userId: user.id, expiresAt: new Date(Date.now() + HOURS * 3_600_000) } });
    await this.log(user.login, 'вход');
    return { token: t, user: { id: user.id, name: user.name, login: user.login, role: user.role } };
  }

  async find(t: string | undefined): Promise<CurrentUser | null> {
    if (!t) return null;
    const s = await this.db.session.findUnique({ where: { hash: sha(t) }, include: { user: true } });
    if (!s || s.expiresAt < new Date()) return null;
    const { id, name, login, role } = s.user;
    return { id, name, login, role };
  }

  logout(t: string) { return this.db.session.deleteMany({ where: { hash: sha(t) } }); }
}

/** Проверяет каждое обращение к API. Закрыто всё, что не помечено @Public. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private access: Access, private reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>('public', targets)) return true;
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    const user = await this.access.find(token(req));
    if (!user) throw new UnauthorizedException('Войдите в систему');
    req.user = user;
    const roles = this.reflector.getAllAndOverride<Role[]>('roles', targets);
    if (roles && !roles.includes(user.role)) {
      await this.access.log(user.login, 'отказ в доступе', `${req.method} ${req.path}`);
      throw new ForbiddenException(`Роль «${ROLE[user.role]}» не даёт права на это действие`);
    }
    return true;
  }
}

@Controller('api')
export class AccessController {
  constructor(private access: Access, private db: Db) {}

  @Public() @Get('health')
  async health() { await this.db.$queryRaw`SELECT 1`; return { ok: true, demo: process.env.DEMO === '1' }; }

  @Public() @Post('login')
  async login(@Body() dto: Dto, @Res({ passthrough: true }) res: Response) {
    const { token: t, user } = await this.access.login(read.text(dto.login, 'Логин', 50), read.text(dto.password, 'Пароль', 200));
    // В бою добавить secure: true. Демо работает на localhost без HTTPS.
    res.cookie(COOKIE, t, { httpOnly: true, sameSite: 'strict', maxAge: HOURS * 3_600_000, path: '/api' });
    return user;
  }

  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.access.logout(token(req)!);
    res.clearCookie(COOKIE, { path: '/api' });
    return { ok: true };
  }

  @Get('me') me(@Req() req: AuthRequest) { return req.user; }

  @Get('access-log') @Roles('manager')
  journal() { return this.db.accessLog.findMany({ orderBy: { id: 'desc' }, take: 100 }); }
}
