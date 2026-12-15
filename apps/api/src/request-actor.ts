import type {Request} from 'express';
import type {Actor} from './security';

export type AuthRequest = Request & { actor: Actor };
export const who = (req: Request) => (req as AuthRequest).actor;
