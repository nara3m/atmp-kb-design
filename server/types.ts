export interface Env {
  DATABASE_URL: string;
  REPO_URL: string;
  REPO: string;
  REPO_TOKEN: string;
  REPO_BRANCH: string;
  LETTERMINT_TOKEN: string;
  AHASEND_ACCOUNT_ID: string;
  AHASEND_API_KEY: string;
  MAIL_FROM: string;
  MAIL_NAME: string;
  PUBLIC_URL: string;
  ADMIN_EMAIL: string;
  DESIGN_REPO: string;
  DESIGN_PUBLIC_KEY: string;
  DESIGN_SITE: string;
}

export type Role = "viewer" | "editor" | "senior_editor" | "admin";

export const ROLE_RANK: Record<Role, number> = { viewer: 0, editor: 1, senior_editor: 2, admin: 3 };

export interface Profile {
  uid: string;
  name: string;
  affiliation: string;
  email: string;
  role: Role;
  approved: boolean;
  declined: boolean;
}

export interface Caller {
  uid: string;
  email: string;
  verified: boolean;
  profile: Profile;
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
