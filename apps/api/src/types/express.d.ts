// What our middleware puts on `res.locals`, typed (set by requireSession in session.ts).
import "express-serve-static-core";

declare module "express-serve-static-core" {
  interface Locals {
    user?: {
      id: string;
      email: string;
      name: string;
      emailVerified: boolean;
      role?: string | null | undefined;
    };
    userId?: string;
  }
}
