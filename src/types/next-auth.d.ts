import { DefaultUser, DefaultSession, DefaultJWT } from "next-auth";

declare module "next-auth" {
  interface User extends DefaultUser {
    role?: string;
    phone?: string | null;
  }
  interface Session extends DefaultSession {
    user: {
      id: string;
      role?: string;
      plan?: string;
      phone?: string | null;
      canAddEmail?: boolean;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT extends DefaultJWT {
    id?: string;
    role?: string;
    plan?: string;
    phone?: string | null;
    sessionVersion?: number;
    canAddEmail?: boolean;
  }
}
