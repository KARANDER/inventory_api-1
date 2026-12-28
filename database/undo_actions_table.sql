-- =======================================================
-- Database Migration: undo_actions Table
-- Description: Stores full before/after action snapshots for safe enterprise undo rollbacks
-- =======================================================

CREATE TABLE IF NOT EXISTS `undo_actions` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `user_id` INT NULL,
  `user_name` VARCHAR(100) NULL,
  `module` VARCHAR(100) NOT NULL,
  `action_type` VARCHAR(100) NOT NULL,
  `record_id` VARCHAR(100) NULL,
  `record_identifier` VARCHAR(255) NULL,
  `description` VARCHAR(500) NOT NULL,
  `target_table` VARCHAR(100) NULL,
  `undo_mode` VARCHAR(50) NULL DEFAULT 'CUSTOM_HANDLER',
  `before_data` LONGTEXT NULL,
  `after_data` LONGTEXT NULL,
  `action_data` LONGTEXT NULL,
  `status` ENUM('ACTIVE', 'UNDONE', 'FAILED') DEFAULT 'ACTIVE',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `undone_at` TIMESTAMP NULL,
  `undone_by_user_id` INT NULL,
  `undone_by_user_name` VARCHAR(100) NULL,
  `error_message` TEXT NULL,
  INDEX `idx_user_created` (`user_id`, `created_at`),
  INDEX `idx_module_status` (`module`, `status`),
  INDEX `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
