export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  departmentId: string | null;
  roles: string[];
  permissions: Set<string>;
  sessionId: string;
  mustChangePassword: boolean;
}
