CREATE TABLE IF NOT EXISTS `manpower_outsourcing_requests` (
  `id` int NOT NULL AUTO_INCREMENT,
  `requested_by` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `requester_id` varchar(50) COLLATE utf8mb4_general_ci NOT NULL,
  `requester_department` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `requester_position` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `request_date` date DEFAULT NULL,
  `status` varchar(50) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Pending',
  `last_reminder_sent` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
