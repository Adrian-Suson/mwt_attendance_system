const { getClient } = require("../db");

const EMPLOYEE_ROLES = [
  "GCM",
  "GCM Staff",
  "CM",
  "FCR",
  "Driver",
  "Embalmer",
  "Attendant",
  "Attendant/Asst Embalmer",
  "Driver/Asst Embalmer",
  "Driver/Attendant",
  "Driver/Embalmer",
];

function normalizeEmail(email) {
  return typeof email === "string" ? email.trim() || null : email || null;
}

async function getAllEmployees(
  page = 1,
  pageSize = 10,
  search = "",
  chapelId,
  options = {},
) {
  const client = getClient();
  const offset = (page - 1) * pageSize;
  const searchTerm = search.trim().toLowerCase();

  const filterParams = [];
  const conditions = [];
  const sortColumns = {
    name: "LOWER(TRIM(CONCAT_WS(' ', e.first_name, e.middle_name, e.last_name)))",
    role: `CASE LOWER(TRIM(COALESCE(e.role, '')))
      WHEN 'gcm' THEN 0
      WHEN 'cm' THEN 1
      WHEN 'gcm staff' THEN 2
      WHEN 'fcr' THEN 3
      WHEN 'driver' THEN 4
      WHEN 'embalmer' THEN 5
      WHEN 'attendant' THEN 6
      WHEN 'attendant/asst embalmer' THEN 7
      WHEN 'driver/asst embalmer' THEN 8
      WHEN 'driver/attendant' THEN 9
      WHEN 'driver/embalmer' THEN 10
      ELSE 11
    END`,
    chapel: "LOWER(COALESCE(c.name, ''))",
    status: "LOWER(COALESCE(e.status, ''))",
  };
  const sortColumn = sortColumns[options.sortBy] || sortColumns.name;
  const sortDirection =
    String(options.sortDirection).toLowerCase() === "desc" ? "DESC" : "ASC";

  if (searchTerm) {
    filterParams.push(`%${searchTerm}%`);
    conditions.push(`(
      LOWER(e.first_name) LIKE $1 OR
      LOWER(COALESCE(e.middle_name, '')) LIKE $1 OR
      LOWER(e.last_name) LIKE $1 OR
      LOWER(COALESCE(e.email, '')) LIKE $1 OR
      LOWER(e.role) LIKE $1 OR
      LOWER(COALESCE(e.employment_type, '')) LIKE $1 OR
      LOWER(COALESCE(c.name, '')) LIKE $1 OR
      LOWER(TRIM(CONCAT_WS(' ', e.first_name, e.middle_name, e.last_name))) LIKE $1
    )`);
  }

  if (chapelId) {
    filterParams.push(chapelId);
    conditions.push(`(
      e.chapel_id = $${filterParams.length} OR
      EXISTS (
        SELECT 1 FROM employee_chapels ec
        WHERE ec.employee_id = e.id AND ec.chapel_id = $${filterParams.length}
      )
    )`);
  }

  if (options.status) {
    filterParams.push(options.status);
    conditions.push(`LOWER(COALESCE(e.status, '')) = LOWER($${filterParams.length})`);
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const attendanceDateParam = options.attendanceDate
    ? filterParams.length + 1
    : null;
  const dayOffStartDateParam =
    options.dayOffStartDate && options.dayOffEndDate
      ? filterParams.length + (options.attendanceDate ? 2 : 1)
      : null;
  const dayOffEndDateParam = dayOffStartDateParam
    ? dayOffStartDateParam + 1
    : null;
  const queryParams = [...filterParams];
  if (options.attendanceDate) queryParams.push(options.attendanceDate);
  if (dayOffStartDateParam) {
    queryParams.push(options.dayOffStartDate, options.dayOffEndDate);
  }
  const limitIdx = queryParams.length + 1;
  const offsetIdx = queryParams.length + 2;
  queryParams.push(pageSize, offset);

  const result = await client.query(
    `SELECT e.*, c.name AS chapel_name,
            s.time_in AS scheduled_time_in,
            s.time_out AS scheduled_time_out
            ${attendanceDateParam ? `,
            ar.status AS attendance_status,
            ar.check_in AS attendance_check_in,
            ar.check_out AS attendance_check_out,
            EXISTS (
              SELECT 1
              FROM employee_day_offs edo
              WHERE edo.employee_id = e.id
                AND edo.day_off_date = $${attendanceDateParam}
            ) AS is_day_off` : ""}
            ${dayOffStartDateParam ? `,
            ARRAY(
              SELECT TO_CHAR(edo.day_off_date, 'YYYY-MM-DD')
              FROM employee_day_offs edo
              WHERE edo.employee_id = e.id
                AND edo.day_off_date BETWEEN $${dayOffStartDateParam} AND $${dayOffEndDateParam}
              ORDER BY edo.day_off_date
            ) AS day_off_dates` : ""}
     FROM employees e
     LEFT JOIN chapels c ON c.id = e.chapel_id
     LEFT JOIN employee_schedules s
       ON s.employee_id = e.id
      AND s.schedule_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date
     ${attendanceDateParam ? `LEFT JOIN LATERAL (
       SELECT ar.status, ar.check_in, ar.check_out
       FROM attendance_records ar
       WHERE ar.employee_id = e.id
         AND ar.attendance_date = $${attendanceDateParam}
       ORDER BY ar.id DESC
       LIMIT 1
     ) ar ON TRUE` : ""}
     ${whereClause}
     ORDER BY ${sortColumn} ${sortDirection}, e.id ASC
     LIMIT $${limitIdx}
     OFFSET $${offsetIdx}`,
    queryParams,
  );

  const countResult = await client.query(
    `SELECT COUNT(*) AS total
     FROM employees e
     LEFT JOIN chapels c ON c.id = e.chapel_id
     ${whereClause}`,
    filterParams,
  );

  return {
    rows: result.rows,
    total: parseInt(countResult.rows[0].total, 10),
    page,
    pageSize,
  };
}

async function getPublicEmployeeNames() {
  const client = getClient();
  const result = await client.query(
    `SELECT e.id, e.first_name, e.middle_name, e.last_name,
            s.time_in AS scheduled_time_in,
            s.time_out AS scheduled_time_out
    FROM employees e
     LEFT JOIN employee_schedules s
       ON s.employee_id = e.id
      AND s.schedule_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date
     WHERE LOWER(COALESCE(e.status, 'active')) <> 'inactive'
     ORDER BY e.first_name ASC, e.last_name ASC, e.id ASC`,
  );
  return result.rows;
}

async function getPublicEmployeesByNameAndChapel(name, chapelName) {
  const client = getClient();
  const result = await client.query(
    `SELECT e.id
     FROM employees e
     LEFT JOIN chapels c ON c.id = e.chapel_id
     WHERE LOWER(TRIM(COALESCE(
       NULLIF(CONCAT_WS(
         ' ',
         NULLIF(TRIM(e.first_name), ''),
         NULLIF(TRIM(e.middle_name), ''),
         NULLIF(TRIM(e.last_name), '')
       ), ''),
       NULLIF(TRIM(e.name), ''),
       e.email
     ))) = LOWER(TRIM($1))
       AND (
         LOWER(TRIM(c.name)) = LOWER(TRIM($2))
         OR EXISTS (
           SELECT 1
           FROM employee_chapels ec
           JOIN chapels assigned_chapel ON assigned_chapel.id = ec.chapel_id
           WHERE ec.employee_id = e.id
             AND LOWER(TRIM(assigned_chapel.name)) = LOWER(TRIM($2))
         )
       )
       AND LOWER(COALESCE(e.status, 'active')) <> 'inactive'
     ORDER BY e.id
     LIMIT 2`,
    [name, chapelName],
  );
  return result.rows;
}

async function getEmployeeById(id, chapelId) {
  const client = getClient();
  const scope = chapelId
    ? `AND (e.chapel_id = $2 OR EXISTS (
        SELECT 1 FROM employee_chapels ec
        WHERE ec.employee_id = e.id AND ec.chapel_id = $2
      ))`
    : "";
  const result = await client.query(
    `SELECT e.*, c.name AS chapel_name, c.location AS chapel_location
     FROM employees e
     LEFT JOIN chapels c ON c.id = e.chapel_id
    WHERE e.id = $1 ${scope}`,
    chapelId ? [id, chapelId] : [id],
  );
  return result.rows[0] || null;
}

async function createEmployee(data) {
  const client = getClient();

  let first_name = data.first_name || null;
  let middle_name = data.middle_name || null;
  let last_name = data.last_name || null;
  if (!first_name && data.name) {
    const parts = data.name.trim().split(/\s+/);
    first_name = parts.shift() || null;
    last_name = parts.join(" ") || null;
  }

  const result = await client.query(
    `INSERT INTO employees (
       first_name, middle_name, last_name, email, phone, role,
      chapel_id, employment_type, status, hire_date, day_off
     )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      first_name,
      middle_name,
      last_name,
      normalizeEmail(data.email),
      data.phone || null,
      data.role,
      data.chapel_id || null,
      data.employment_type || "Regular",
      data.status || "active",
      data.hire_date || null,
      data.day_off || "Sunday",
    ],
  );

  return result.rows[0];
}

async function updateEmployee(id, updates, chapelId) {
  const client = getClient();

  const allowed = [
    "first_name",
    "middle_name",
    "last_name",
    "email",
    "phone",
    "role",
    "employment_type",
    "chapel_id",
    "status",
    "hire_date",
    "day_off",
  ];

  const sets = [];
  const values = [];
  let idx = 1;

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      sets.push(`${key} = $${idx}`);
      values.push(
        key === "email" ? normalizeEmail(updates[key]) : updates[key],
      );
      idx += 1;
    }
  }

  if (sets.length === 0) {
    return getEmployeeById(id, chapelId);
  }

  sets.push("updated_at = NOW()");
  values.push(id);
  const idParam = idx;
  const scope = chapelId
    ? ` AND (chapel_id = $${idParam + 1} OR EXISTS (
        SELECT 1 FROM employee_chapels ec
        WHERE ec.employee_id = employees.id AND ec.chapel_id = $${idParam + 1}
      ))`
    : "";

  if (chapelId) {
    values.push(chapelId);
  }

  const result = await client.query(
    `UPDATE employees SET ${sets.join(", ")} WHERE id = $${idParam}${scope} RETURNING *`,
    values,
  );
  return result.rows[0] || null;
}

async function deleteEmployee(id) {
  const client = getClient();
  const result = await client.query(
    "DELETE FROM employees WHERE id = $1 RETURNING *",
    [id],
  );
  return result.rows[0] || null;
}

module.exports = {
  EMPLOYEE_ROLES,
  getAllEmployees,
  getPublicEmployeeNames,
  getPublicEmployeesByNameAndChapel,
  getEmployeeById,
  createEmployee,
  updateEmployee,
  deleteEmployee,
};
