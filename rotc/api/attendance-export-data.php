<?php
/** Load session details and the frozen roster for printable attendance exports. */
function attendance_export_load_session_data(PDO $pdo, int $scheduleId): array {
    schema_require('training_sessions', ['id', 'title', 'activity_type', 'session_date', 'starts_at', 'ends_at', 'location']);
    schema_require('session_roster', ['session_id', 'cadet_id', 'platoon_id_at_session', 'eligibility']);
    schema_require('attendance', ['id', 'session_id', 'cadet_id', 'status', 'method', 'first_in_at', 'last_out_at']);
    schema_require('attendance_events', ['id', 'session_id', 'cadet_id', 'attendance_id', 'event_type', 'source', 'occurred_at']);
    schema_require('cadets', ['id', 'cadet_number', 'first_name', 'last_name', 'course', 'year_level']);
    schema_require('platoons', ['id', 'name']);

    $scheduleStmt = $pdo->prepare(
        "SELECT s.id AS schedule_id, s.title AS activity_name, s.activity_type,
                s.session_date AS training_date, TIME(s.starts_at) AS start_time,
                TIME(s.ends_at) AS end_time, s.location,
                GROUP_CONCAT(DISTINCT p.name ORDER BY p.name SEPARATOR ', ') AS selected_platoon_names,
                COUNT(DISTINCT sr.platoon_id_at_session) AS selected_platoon_count
         FROM training_sessions s
         LEFT JOIN session_roster sr ON sr.session_id = s.id
         LEFT JOIN platoons p ON p.id = sr.platoon_id_at_session
         WHERE s.id = :sid
         GROUP BY s.id"
    );
    $scheduleStmt->execute([':sid' => $scheduleId]);
    $schedule = $scheduleStmt->fetch();
    if (!$schedule) fail('The selected training session could not be found.', 404);
    if ((int)$schedule['selected_platoon_count'] > 0) {
        $schedule['export_scope_label'] = 'Session roster by platoon: ' . (string)$schedule['selected_platoon_names'];
        $schedule['platoon_id'] = -1;
        $schedule['scheduled_platoon_name'] = (string)$schedule['selected_platoon_names'];
    } else {
        $schedule['export_scope_label'] = 'Saved session roster';
        $schedule['platoon_id'] = null;
        $schedule['scheduled_platoon_name'] = null;
    }

    $cadetStmt = $pdo->prepare(
        "SELECT sr.cadet_id, sr.platoon_id_at_session,
                c.cadet_number AS student_id, c.first_name, c.last_name, c.course, c.year_level,
                p.name AS platoon_name, a.status, a.method,
                COALESCE(a.first_in_at, a.last_out_at) AS time_recorded,
                a.first_in_at AS first_in, a.last_out_at AS last_out,
                (SELECT MIN(e.occurred_at) FROM attendance_events e
                 WHERE e.session_id = :sid_qr AND e.cadet_id = sr.cadet_id AND e.event_type = 'IN' AND LOWER(e.source) = 'qr') AS first_qr_in,
                (SELECT COUNT(*) FROM attendance_events e
                 WHERE e.session_id = :sid_in AND e.cadet_id = sr.cadet_id AND e.event_type = 'IN') AS in_count,
                (SELECT COUNT(*) FROM attendance_events e
                 WHERE e.session_id = :sid_out AND e.cadet_id = sr.cadet_id AND e.event_type = 'OUT') AS out_count
         FROM session_roster sr
         JOIN cadets c ON c.id = sr.cadet_id
         LEFT JOIN platoons p ON p.id = sr.platoon_id_at_session
         LEFT JOIN attendance a ON a.session_id = sr.session_id AND a.cadet_id = sr.cadet_id
         WHERE sr.session_id = :sid_roster AND sr.eligibility = 'eligible'
         ORDER BY p.name, c.last_name, c.first_name, c.cadet_number"
    );
    $cadetStmt->execute([':sid_qr' => $scheduleId, ':sid_in' => $scheduleId, ':sid_out' => $scheduleId, ':sid_roster' => $scheduleId]);
    $groups = [];
    foreach ($cadetStmt->fetchAll() as $cadet) {
        $key = $cadet['platoon_id_at_session'] === null ? 'unassigned' : (string)$cadet['platoon_id_at_session'];
        $groupName = $cadet['platoon_name'] ?: 'Unassigned Cadets';
        if (!isset($groups[$key])) $groups[$key] = ['name' => $groupName, 'rows' => []];
        $cadet['export_status'] = $cadet['status'] ? status_label($cadet['status']) : 'Not Recorded';
        if ($cadet['method'] !== null) $cadet['method'] = status_label($cadet['method']);
        $groups[$key]['rows'][] = $cadet;
    }

    $eventStmt = $pdo->prepare(
        "SELECT p.name AS platoon_name, c.cadet_number AS student_id, c.first_name, c.last_name,
                e.event_type, e.occurred_at AS recorded_at, e.source
         FROM attendance_events e
         JOIN session_roster sr ON sr.session_id = e.session_id AND sr.cadet_id = e.cadet_id
         JOIN cadets c ON c.id = e.cadet_id
         LEFT JOIN platoons p ON p.id = sr.platoon_id_at_session
         WHERE e.session_id = :sid ORDER BY e.occurred_at, e.id"
    );
    $eventStmt->execute([':sid' => $scheduleId]);
    return ['schedule' => $schedule, 'groups' => array_values($groups), 'events' => $eventStmt->fetchAll()];
}
