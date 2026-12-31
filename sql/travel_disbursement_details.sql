-- Additive fields from the Travel Request and Disbursement forms.
-- Existing requests keep their original document paths and do not need a child row.
CREATE TABLE IF NOT EXISTS travel_form_details (
    travel_id INT PRIMARY KEY,
    proj_name VARCHAR(255), model_no VARCHAR(255), person_in_charge VARCHAR(255),
    dep_departure_dest VARCHAR(255), dep_arrival_dest VARCHAR(255), dep_date DATE, dep_arr_date DATE,
    ret_departure_dest VARCHAR(255), ret_arrival_dest VARCHAR(255), ret_date DATE, ret_arr_date DATE,
    FOREIGN KEY (travel_id) REFERENCES travel(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS disbursement_project_details (
    disbursement_id INT PRIMARY KEY,
    proj_name VARCHAR(255), model_no VARCHAR(255), person_in_charge VARCHAR(255),
    FOREIGN KEY (disbursement_id) REFERENCES disbursements(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS disbursement_documents (
    id INT AUTO_INCREMENT PRIMARY KEY,
    disbursement_id INT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(64) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    FOREIGN KEY (disbursement_id) REFERENCES disbursements(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
