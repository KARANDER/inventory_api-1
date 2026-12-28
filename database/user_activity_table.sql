-- ============================================
-- User Activity (System History) Table
-- ============================================
-- Tracks ALL user actions across the system (CREATE, UPDATE, DELETE, UNDO, LOGIN, BACKUP, LOCK, etc.)

CREATE TABLE IF NOT EXISTS `user_activity` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `user_id` INT(11) NULL,
  `user_name` VARCHAR(191) NOT NULL,
  `model_name` VARCHAR(191) NOT NULL COMMENT 'Page / model name (e.g., accounts, inventory_items, invoices)',
  `action_type` VARCHAR(50) NOT NULL,
  `record_id` VARCHAR(100) DEFAULT NULL COMMENT 'Affected record primary key or identifier',
  `record_label` VARCHAR(255) DEFAULT NULL COMMENT 'Human-readable identifier (e.g. SI #26/27-101)',
  `description` TEXT DEFAULT NULL,
  `changes` LONGTEXT DEFAULT NULL COMMENT 'JSON object storing old and new values / snapshots',
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`),
  KEY `idx_model_name` (`model_name`),
  KEY `idx_action_type` (`action_type`),
  KEY `idx_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
