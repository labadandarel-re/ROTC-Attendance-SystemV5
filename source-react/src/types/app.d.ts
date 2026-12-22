export type UserRole = 'admin' | 'cadet';
export type AnnouncementPriority = 'Normal' | 'Important' | 'Urgent';

export interface SessionUser {
  user_id: number;
  username: string;
  role: UserRole;
  name: string;
  must_change_password: boolean;
}

export interface DashboardAnnouncement {
  announcement_id: number;
  title: string;
  message: string;
  priority: AnnouncementPriority;
  publish_at: string | null;
  expires_at: string | null;
  created_at: string;
}
