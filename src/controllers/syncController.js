const { getClient } = require("../db");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_STATUSES = new Set(["present", "late", "absent", "on_leave", "day_off"]);

function normalizeClockTime(value) {
  if (!value) return null;
  const text = String(value).trim();
  const match = text.match(/(?:T|\s)(\d{2}:\d{2}(?::\d{2})?)|^(\d{2}:\d{2}(?::\d{2})?)$/);
  return (match?.[1] || match?.[2] || "").slice(0, 8) || null;
}

async function isEmployeeAuthorized(client, user, employeeId) {
  if (user.role === "gcm_super_admin") return true;

  if (user.role === "cm_admin") {
    if (!user.chapel_id) return false;
    const result = await client.query(
      `SELECT 1
       FROM employees e
       WHERE e.id = $1
         AND (
           e.chapel_id = $2
           OR EXISTS (
             SELECT 1 FROM employee_chapels ec
             WHERE ec.employee_id = e.id AND ec.chapel_id = $2
           )
         )`,
      [employeeId, user.chapel_id],
    );
    return Boolean(result.rows[0]);
  }

  return false;
}

async function syncAttendance(req, res) {
  const records = Array.isArray(req.body?.records) ? req.body.records : [];
  if (records.length === 0) {
    return res.status(400).json({ error: "At least one attendance record is required." });
  }

  const pool = getClient();
  const client = await pool.connect();
  const synced = [];
  const failed = [];

  try {
    await client.query("BEGIN");

    for (const record of records) {
      try {
        const clientRecordId = String(record.id || "").trim();
        const employeeId = Number(record.employee_id);
        const attendanceDate = String(record.attendance_date || "").trim();

        if (!UUID_PATTERN.test(clientRecordId)) {
          throw new Error("A valid UUID client_record_id is required.");
        }
        if (!Number.isInteger(employeeId) || employeeId <= 0) {
          throw new Error("A valid employee_id is required.");
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate)) {
          throw new Error("A valid attendance_date is required.");
        }
        if (!VALID_STATUSES.has(String(record.status || "").trim())) {
          throw new Error("A valid attendance status is required.");
        }
        if (!(await isEmployeeAuthorized(client, req.user, employeeId))) {
          throw new Error("You are not authorized to submit attendance for this employee.");
        }

        const existingIdempotent = await client.query(
          `SELECT ar.*
           FROM attendance_records ar
           WHERE ar.client_record_id = $1`,
          [clientRecordId],
        );
        if (existingIdempotent.rows[0]) {
          synced.push(clientRecordId);
          continue;
        }

        const existingByDate = await client.query(
          `SELECT *
           FROM attendance_records
           WHERE employee_id = $1 AND attendance_date = $2
           LIMIT 1`,
          [employeeId, attendanceDate],
        );

        const existing = existingByDate.rows[0] || null;
        const checkIn = normalizeClockTime(record.check_in);
        const checkOut = normalizeClockTime(record.check_out);
        let saved;

        if (existing) {
          const result = await client.query(
            `UPDATE attendance_records
             SET status = $2,
                 check_in = $3,
                 check_out = $4,
                 working_hours = $5,
                 source = $6,
                 notes = $7,
                 client_record_id = $8,
                 device_timestamp = $9,
                 device_timezone = $10,
                 server_received_at = NOW(),
                 sync_source = $11,
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [
              existing.id,
              record.status,
              checkIn,
              checkOut,
              record.working_hours ?? 0,
              record.source || "offline-sync",
              record.notes || null,
              clientRecordId,
              record.device_timestamp || null,
              record.device_timezone || null,
              record.sync_source || "offline",
            ],
          );
          saved = result.rows[0];
        } else {
          const result = await client.query(
            `INSERT INTO attendance_records (
               employee_id, attendance_date, status, check_in, check_out,
               working_hours, source, notes, client_record_id,
               device_timestamp, device_timezone, server_received_at, sync_source
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),$12)
             RETURNING *`,
            [
              employeeId,
              attendanceDate,
              record.status,
              checkIn,
              checkOut,
              record.working_hours ?? 0,
              record.source || "offline-sync",
              record.notes || null,
              clientRecordId,
              record.device_timestamp || null,
              record.device_timezone || null,
              record.sync_source || "offline",
            ],
          );
          saved = result.rows[0];
        }

        if (saved) synced.push(clientRecordId);
      } catch (error) {
        failed.push({
          id: record?.id || null,
          error: error.message,
        });
      }
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    return res.status(500).json({
      success: false,
      error: "Synchronization transaction failed.",
      detail: error.message,
      synced,
      failed,
    });
  } finally {
    client.release();
  }

  return res.json({
    success: failed.length === 0,
    synced,
    failed,
  });
}

module.exports = { syncAttendance };
