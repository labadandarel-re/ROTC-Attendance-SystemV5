-- ADSSU ROTC MANAGEMENT SYSTEM V5.1 - MariaDB 10.11 / MySQL 8 schema
-- DANGER: FRESH INSTALL ONLY. The script DROPS and recreates V3 tables in adssu_rotc_v3.
-- NEVER run against an existing/live database containing cadet, user, schedule, or attendance data.
-- The V5.1 installer does NOT import this file. Back up first; use only for a brand-new empty database.

CREATE DATABASE IF NOT EXISTS adssu_rotc_v3
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE adssu_rotc_v3;

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS login_attempts;
DROP TABLE IF EXISTS user_sessions;
DROP TABLE IF EXISTS schema_migrations;
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS training_schedules;
DROP TABLE IF EXISTS attendance_correction_requests;
DROP TABLE IF EXISTS announcement_reads;
DROP TABLE IF EXISTS announcement_cadets;
DROP TABLE IF EXISTS announcement_formations;
DROP TABLE IF EXISTS announcements;
DROP TABLE IF EXISTS cadet_formation_history;
DROP TABLE IF EXISTS attendance_events;
DROP TABLE IF EXISTS attendance;
DROP TABLE IF EXISTS session_roster;
DROP TABLE IF EXISTS session_formations;
DROP TABLE IF EXISTS training_sessions;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS cadets;
DROP TABLE IF EXISTS platoons;
DROP TABLE IF EXISTS stations;
DROP TABLE IF EXISTS formations;
SET FOREIGN_KEY_CHECKS = 1;

CREATE TABLE formations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(100) NOT NULL,
  description TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY uq_formations_name (name)
) ENGINE=InnoDB;

CREATE TABLE platoons (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  formation_id BIGINT UNSIGNED NULL,
  name VARCHAR(80) NOT NULL,
  description TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_platoons_formation_name (formation_id, name),
  CONSTRAINT fk_platoons_formation FOREIGN KEY (formation_id) REFERENCES formations(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE cadets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cadet_number VARCHAR(40) NOT NULL,
  first_name VARCHAR(80) NOT NULL,
  middle_name VARCHAR(80) NULL,
  last_name VARCHAR(80) NOT NULL,
  suffix VARCHAR(20) NULL,
  course VARCHAR(80) NULL,
  year_level SMALLINT NULL,
  contact_no VARCHAR(30) NULL,
  address TEXT NULL,
  email VARCHAR(254) NULL,
  facebook_url TEXT NULL,
  photo_path TEXT NULL,
  qr_token_hash VARCHAR(255) NOT NULL,
  platoon_id BIGINT UNSIGNED NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  archived_at DATETIME(3) NULL,
  archive_reason TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY uq_cadets_number (cadet_number), UNIQUE KEY uq_cadets_qr_hash (qr_token_hash),
  KEY idx_cadets_platoon_active_archived (platoon_id, is_active, archived_at),
  CONSTRAINT chk_cadets_year_level CHECK (year_level IS NULL OR year_level BETWEEN 1 AND 8),
  CONSTRAINT fk_cadets_platoon FOREIGN KEY (platoon_id) REFERENCES platoons(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE stations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(100) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY uq_stations_name (name)
) ENGINE=InnoDB;

CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(80) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(24) NOT NULL,
  cadet_id BIGINT UNSIGNED NULL,
  station_id BIGINT UNSIGNED NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  must_change_password TINYINT(1) NOT NULL DEFAULT 0,
  session_version INT UNSIGNED NOT NULL DEFAULT 1,
  failed_login_count INT NOT NULL DEFAULT 0,
  locked_until DATETIME(3) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY uq_users_username (username), UNIQUE KEY uq_users_cadet (cadet_id),
  KEY idx_users_station (station_id), KEY idx_users_created_by (created_by),
  CONSTRAINT chk_users_role CHECK (role IN ('admin','attendance_officer','cadet')),
  CONSTRAINT chk_users_cadet_role CHECK ((role = 'cadet' AND cadet_id IS NOT NULL) OR (role <> 'cadet' AND cadet_id IS NULL)),
  CONSTRAINT fk_users_cadet FOREIGN KEY (cadet_id) REFERENCES cadets(id) ON DELETE RESTRICT,
  CONSTRAINT fk_users_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE SET NULL,
  CONSTRAINT fk_users_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE training_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title VARCHAR(160) NOT NULL,
  activity_type VARCHAR(80) NOT NULL DEFAULT 'Regular ROTC Training',
  session_date DATE NOT NULL,
  starts_at TIME NOT NULL,
  ends_at TIME NOT NULL,
  attendance_opens_at TIME NULL,
  attendance_closes_at TIME NULL,
  grace_minutes SMALLINT NOT NULL DEFAULT 15,
  location VARCHAR(160) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled',
  roster_scope VARCHAR(16) NOT NULL DEFAULT 'legacy',
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY idx_sessions_date_status (session_date, status),
  CONSTRAINT chk_sessions_grace CHECK (grace_minutes BETWEEN 0 AND 360),
  CONSTRAINT chk_sessions_status CHECK (status IN ('scheduled','open','closed','cancelled')),
  CONSTRAINT chk_sessions_time CHECK (ends_at > starts_at),
  CONSTRAINT fk_sessions_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE session_formations (
  session_id BIGINT UNSIGNED NOT NULL,
  formation_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (session_id, formation_id), KEY idx_session_formations_formation (formation_id),
  CONSTRAINT fk_session_formations_session FOREIGN KEY (session_id) REFERENCES training_sessions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_session_formations_formation FOREIGN KEY (formation_id) REFERENCES formations(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE session_roster (
  session_id BIGINT UNSIGNED NOT NULL,
  cadet_id BIGINT UNSIGNED NOT NULL,
  formation_id_at_session BIGINT UNSIGNED NULL,
  platoon_id_at_session BIGINT UNSIGNED NULL,
  eligibility VARCHAR(16) NOT NULL DEFAULT 'eligible',
  PRIMARY KEY (session_id, cadet_id),
  KEY idx_roster_formation (session_id, formation_id_at_session),
  CONSTRAINT chk_roster_eligibility CHECK (eligibility IN ('eligible','excluded')),
  CONSTRAINT fk_roster_session FOREIGN KEY (session_id) REFERENCES training_sessions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_roster_cadet FOREIGN KEY (cadet_id) REFERENCES cadets(id) ON DELETE RESTRICT,
  CONSTRAINT fk_roster_formation FOREIGN KEY (formation_id_at_session) REFERENCES formations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_roster_platoon FOREIGN KEY (platoon_id_at_session) REFERENCES platoons(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE training_session_platoons (
  session_id BIGINT UNSIGNED NOT NULL,
  platoon_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (session_id, platoon_id),
  KEY idx_training_session_platoons_platoon (platoon_id),
  CONSTRAINT fk_training_session_platoons_session FOREIGN KEY (session_id) REFERENCES training_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_training_session_platoons_platoon FOREIGN KEY (platoon_id) REFERENCES platoons(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE attendance (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  session_id BIGINT UNSIGNED NOT NULL,
  cadet_id BIGINT UNSIGNED NOT NULL,
  formation_id_at_scan BIGINT UNSIGNED NULL,
  platoon_id_at_scan BIGINT UNSIGNED NULL,
  status VARCHAR(16) NOT NULL,
  method VARCHAR(16) NOT NULL,
  first_in_at DATETIME(3) NULL,
  last_out_at DATETIME(3) NULL,
  recorded_by BIGINT UNSIGNED NULL,
  station_id BIGINT UNSIGNED NULL,
  correction_reason TEXT NULL,
  corrected_by BIGINT UNSIGNED NULL,
  corrected_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY uq_attendance_session_cadet (session_id, cadet_id),
  KEY idx_attendance_session_status (session_id, status),
  KEY idx_attendance_cadet_history (cadet_id, created_at),
  KEY idx_attendance_formation (session_id, formation_id_at_scan, status),
  CONSTRAINT chk_attendance_status CHECK (status IN ('present','late','absent','excused')),
  CONSTRAINT chk_attendance_method CHECK (method IN ('qr','manual')),
  CONSTRAINT fk_attendance_session FOREIGN KEY (session_id) REFERENCES training_sessions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_cadet FOREIGN KEY (cadet_id) REFERENCES cadets(id) ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_formation FOREIGN KEY (formation_id_at_scan) REFERENCES formations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_platoon FOREIGN KEY (platoon_id_at_scan) REFERENCES platoons(id) ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_recorder FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_attendance_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE SET NULL,
  CONSTRAINT fk_attendance_corrector FOREIGN KEY (corrected_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE attendance_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  session_id BIGINT UNSIGNED NOT NULL,
  cadet_id BIGINT UNSIGNED NOT NULL,
  attendance_id BIGINT UNSIGNED NULL,
  event_type VARCHAR(12) NOT NULL,
  source VARCHAR(16) NOT NULL,
  officer_id BIGINT UNSIGNED NULL,
  station_id BIGINT UNSIGNED NULL,
  outcome VARCHAR(24) NOT NULL,
  idempotency_key CHAR(36) NULL,
  occurred_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY uq_attendance_events_idempotency (idempotency_key),
  KEY idx_events_station_time (station_id, occurred_at), KEY idx_events_officer_time (officer_id, occurred_at),
  CONSTRAINT chk_event_type CHECK (event_type IN ('IN','OUT','REJECTED')),
  CONSTRAINT chk_event_source CHECK (source IN ('qr','manual')),
  CONSTRAINT fk_events_session FOREIGN KEY (session_id) REFERENCES training_sessions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_events_cadet FOREIGN KEY (cadet_id) REFERENCES cadets(id) ON DELETE RESTRICT,
  CONSTRAINT fk_events_attendance FOREIGN KEY (attendance_id) REFERENCES attendance(id) ON DELETE SET NULL,
  CONSTRAINT fk_events_officer FOREIGN KEY (officer_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_events_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE cadet_formation_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cadet_id BIGINT UNSIGNED NOT NULL,
  from_platoon_id BIGINT UNSIGNED NULL,
  to_platoon_id BIGINT UNSIGNED NULL,
  changed_by BIGINT UNSIGNED NULL,
  reason TEXT NULL,
  effective_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY idx_formation_history_cadet_time (cadet_id, effective_at),
  CONSTRAINT fk_history_cadet FOREIGN KEY (cadet_id) REFERENCES cadets(id) ON DELETE RESTRICT,
  CONSTRAINT fk_history_from_platoon FOREIGN KEY (from_platoon_id) REFERENCES platoons(id) ON DELETE RESTRICT,
  CONSTRAINT fk_history_to_platoon FOREIGN KEY (to_platoon_id) REFERENCES platoons(id) ON DELETE RESTRICT,
  CONSTRAINT fk_history_user FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE announcements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title VARCHAR(180) NOT NULL,
  body TEXT NOT NULL,
  priority VARCHAR(16) NOT NULL DEFAULT 'normal',
  published_at DATETIME(3) NULL,
  expires_at DATETIME(3) NULL,
  is_published TINYINT(1) NOT NULL DEFAULT 0,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY idx_announcements_published (is_published, published_at, expires_at),
  CONSTRAINT chk_announcement_priority CHECK (priority IN ('urgent','important','normal')),
  CONSTRAINT fk_announcements_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE announcement_formations (
  announcement_id BIGINT UNSIGNED NOT NULL,
  formation_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (announcement_id, formation_id),
  CONSTRAINT fk_announcement_formations_announcement FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE,
  CONSTRAINT fk_announcement_formations_formation FOREIGN KEY (formation_id) REFERENCES formations(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE announcement_platoons (
  announcement_id BIGINT UNSIGNED NOT NULL,
  platoon_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (announcement_id, platoon_id),
  KEY idx_announcement_platoons_platoon (platoon_id),
  CONSTRAINT fk_announcement_platoons_announcement FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE,
  CONSTRAINT fk_announcement_platoons_platoon FOREIGN KEY (platoon_id) REFERENCES platoons(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE announcement_cadets (
  announcement_id BIGINT UNSIGNED NOT NULL,
  cadet_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (announcement_id, cadet_id),
  CONSTRAINT fk_announcement_cadets_announcement FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE,
  CONSTRAINT fk_announcement_cadets_cadet FOREIGN KEY (cadet_id) REFERENCES cadets(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE announcement_reads (
  announcement_id BIGINT UNSIGNED NOT NULL,
  cadet_id BIGINT UNSIGNED NOT NULL,
  read_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (announcement_id, cadet_id),
  CONSTRAINT fk_announcement_reads_announcement FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE,
  CONSTRAINT fk_announcement_reads_cadet FOREIGN KEY (cadet_id) REFERENCES cadets(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE attendance_correction_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  attendance_id BIGINT UNSIGNED NOT NULL,
  requested_by BIGINT UNSIGNED NOT NULL,
  requested_status VARCHAR(16) NOT NULL,
  original_status VARCHAR(16) NULL,
  reason TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  reviewed_by BIGINT UNSIGNED NULL,
  review_note TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  reviewed_at DATETIME(3) NULL,
  PRIMARY KEY (id), KEY idx_correction_requests_status (status, created_at),
  CONSTRAINT chk_correction_requested_status CHECK (requested_status IN ('present','late','absent','excused')),
  CONSTRAINT chk_correction_status CHECK (status IN ('pending','approved','rejected')),
  CONSTRAINT fk_correction_attendance FOREIGN KEY (attendance_id) REFERENCES attendance(id) ON DELETE RESTRICT,
  CONSTRAINT fk_correction_requester FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_correction_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE training_schedules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title VARCHAR(180) NOT NULL,
  details TEXT NULL,
  starts_at DATETIME(3) NOT NULL,
  ends_at DATETIME(3) NOT NULL,
  location VARCHAR(180) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY idx_schedules_starts_at (starts_at),
  CONSTRAINT chk_schedule_times CHECK (ends_at > starts_at),
  CONSTRAINT fk_schedules_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_id BIGINT UNSIGNED NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id BIGINT UNSIGNED NULL,
  details JSON NOT NULL,
  ip_address VARCHAR(45) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY idx_audit_actor_time (actor_id, created_at), KEY idx_audit_entity (entity_type, entity_id),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE user_sessions (
  id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY idx_user_sessions_expiry (expires_at), KEY idx_user_sessions_user (user_id),
  CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE login_attempts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(80) NOT NULL,
  ip_address VARCHAR(45) NULL,
  succeeded TINYINT(1) NOT NULL,
  attempted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY idx_login_attempts_username_time (username, attempted_at)
) ENGINE=InnoDB;

CREATE TABLE schema_migrations (
  version VARCHAR(120) NOT NULL,
  applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (version)
) ENGINE=InnoDB;

INSERT INTO formations (name) VALUES
 ('Headquarters'), ('Medics'), ('Map Reading'),
 ('1st Battalion'), ('2nd Battalion'), ('3rd Battalion');

-- No default administrator is created here. Create the first admin through a
-- dedicated secure bootstrap command after the Go backend is configured.
