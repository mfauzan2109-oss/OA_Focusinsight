-- FocusInsight OA System - Base Schema
-- Source: cleaned from the current portal_oa development database dump.
-- Purpose: create shared/core tables only. No test requests, approval history,
-- notifications, or environment-specific CC recipients are included.
--
-- Follow DATABASE_SETUP.md for the feature tables and workflows.

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
SET time_zone = "+00:00";
SET NAMES utf8mb4;

CREATE DATABASE IF NOT EXISTS `portal_oa`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_general_ci;
USE `portal_oa`;

START TRANSACTION;

-- =========================================================
-- Shared reference tables
-- =========================================================

CREATE TABLE IF NOT EXISTS `departments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `department_name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `head_of_department` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `date_created` date DEFAULT NULL,
  `description` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `department_name` (`department_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `user_id` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `password` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `position` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Employee',
  `department` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `company_name` enum('focusinsight','fortuntech') CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'focusinsight',
  `email` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `nationality` enum('Malaysian','Non-Malaysian') COLLATE utf8mb4_general_ci DEFAULT NULL,
  `ic_no` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `passport_no` varchar(50) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `phone_no` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `emergency_contact` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `address` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `employment_type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT 'Full Time',
  `manager` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `join_date` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `basic_salary` decimal(10,2) DEFAULT '0.00',
  `profile_picture` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `workflows` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workflow_type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `workflow_name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `step_order` int NOT NULL,
  `step_label` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `approver_role` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `system_config` (
  `config_key` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `config_value` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  PRIMARY KEY (`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- =========================================================
-- Core P1 request tables
-- Approval-step / notification tables are created separately
-- by database/p1_*_workflow.sql files.
-- =========================================================

CREATE TABLE IF NOT EXISTS `leave` (
  `id` int NOT NULL AUTO_INCREMENT,
  `Employee ID` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `Employee Name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `Department` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `company_name` enum('focusinsight','fortuntech') CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'focusinsight',
  `Leave Type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `Start Date` date NOT NULL,
  `End Date` date NOT NULL,
  `Day type` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `No of Days` decimal(4,1) NOT NULL,
  `Reason` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `Supporting Documen` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `Status` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT 'Pending',
  `Created At` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `last_reminder_sent` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `loans` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` varchar(50) NOT NULL,
  `employee_name` varchar(100) NOT NULL,
  `department` varchar(100) NOT NULL,
  `company_name` enum('focusinsight','fortuntech') NOT NULL DEFAULT 'focusinsight',
  `loan_type` varchar(50) NOT NULL,
  `amount_requested` decimal(10,2) NOT NULL,
  `disbursement_method` varchar(50) NOT NULL,
  `account_holder` varchar(100) NOT NULL,
  `account_number` varchar(50) NOT NULL,
  `bank_details` varchar(100) NOT NULL,
  `supporting_document` varchar(255) DEFAULT NULL,
  `status` varchar(20) DEFAULT 'Pending',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `last_reminder_sent` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `travel` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` varchar(50) NOT NULL,
  `employee_name` varchar(100) NOT NULL,
  `assigned_employees` json DEFAULT NULL,
  `department` varchar(100) DEFAULT NULL,
  `company_name` enum('focusinsight','fortuntech') NOT NULL DEFAULT 'focusinsight',
  `allowance_type` varchar(100) NOT NULL,
  `travel_destination` varchar(255) DEFAULT NULL,
  `travel_mode` varchar(100) DEFAULT NULL,
  `departure_destination` varchar(255) DEFAULT NULL,
  `arrival_destination` varchar(255) DEFAULT NULL,
  `expected_departure_date` date DEFAULT NULL,
  `expected_arrival_date` date DEFAULT NULL,
  `estimated_return_date` date DEFAULT NULL,
  `mileage` varchar(50) DEFAULT NULL,
  `required_accommodation` varchar(10) DEFAULT 'Yes',
  `primary_contact` varchar(150) DEFAULT NULL,
  `contact_phone` varchar(50) DEFAULT NULL,
  `venue_address` text,
  `departure_channel` varchar(255) DEFAULT NULL,
  `departure_time` varchar(20) DEFAULT NULL,
  `arrival_time` varchar(20) DEFAULT NULL,
  `airline` varchar(100) DEFAULT NULL,
  `flight_type` varchar(50) DEFAULT 'Direct flight',
  `checked_baggage` varchar(50) DEFAULT '25kg',
  `flight_cost` decimal(10,2) DEFAULT '0.00',
  `return_channel` varchar(255) DEFAULT NULL,
  `return_departure_time` varchar(20) DEFAULT NULL,
  `return_arrival_time` varchar(20) DEFAULT NULL,
  `return_airline` varchar(100) DEFAULT NULL,
  `return_flight_type` varchar(50) DEFAULT 'Direct flight',
  `return_checked_baggage` varchar(50) DEFAULT '25kg',
  `return_flight_cost` decimal(10,2) DEFAULT '0.00',
  `hotel_channel` varchar(255) DEFAULT NULL,
  `hotel_name` varchar(150) DEFAULT NULL,
  `hotel_duration` varchar(50) DEFAULT NULL,
  `hotel_nights` varchar(50) DEFAULT NULL,
  `hotel_cost` decimal(10,2) DEFAULT '0.00',
  `claim_month` varchar(20) DEFAULT NULL,
  `total_amount` decimal(10,2) DEFAULT '0.00',
  `reason` text,
  `supporting_document` varchar(255) DEFAULT NULL,
  `status` varchar(20) DEFAULT 'Pending',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `last_reminder_sent` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `overtime` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` varchar(50) NOT NULL,
  `employee_name` varchar(100) NOT NULL,
  `department` varchar(100) NOT NULL,
  `company_name` enum('focusinsight','fortuntech') NOT NULL DEFAULT 'focusinsight',
  `ot_date` date NOT NULL,
  `start_time` time NOT NULL,
  `end_time` time NOT NULL,
  `period` varchar(20) NOT NULL,
  `day_type` varchar(50) NOT NULL,
  `ot_allowance` decimal(10,2) DEFAULT '0.00',
  `ot_rate` varchar(10) NOT NULL,
  `night_allowance` tinyint(1) DEFAULT '0',
  `meal_allowance` tinyint(1) DEFAULT '0',
  `reason` text NOT NULL,
  `total_claim` decimal(10,2) NOT NULL,
  `status` varchar(20) DEFAULT 'Pending',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `last_reminder_sent` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `disbursements` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` varchar(50) NOT NULL,
  `employee_name` varchar(150) NOT NULL,
  `department` varchar(100) NOT NULL,
  `company_name` enum('focusinsight','fortuntech') NOT NULL DEFAULT 'focusinsight',
  `total_amount` decimal(15,2) NOT NULL DEFAULT '0.00',
  `supporting_document` varchar(255) DEFAULT NULL,
  `status` varchar(50) NOT NULL DEFAULT 'Pending',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `last_reminder_sent` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `disbursement_items` (
  `id` int NOT NULL AUTO_INCREMENT,
  `disbursement_id` int NOT NULL,
  `invoice_date` date NOT NULL,
  `invoice_no` varchar(100) NOT NULL,
  `supplier_name` varchar(150) NOT NULL,
  `description` text NOT NULL,
  `amount` decimal(10,2) NOT NULL DEFAULT '0.00',
  `remark` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `disbursement_id` (`disbursement_id`),
  CONSTRAINT `disbursement_items_ibfk_1`
    FOREIGN KEY (`disbursement_id`) REFERENCES `disbursements` (`id`)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

COMMIT;
