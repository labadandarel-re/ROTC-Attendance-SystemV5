<?php
require __DIR__ . '/config.php';
require_login('admin');
$pdo = db();
schema_require('cadets', ['id','is_active','archived_at']);
schema_require('platoons', ['id','name','is_active']);
schema_require('formations', ['id','name']);
schema_require('training_sessions', ['id','title','activity_type','session_date','starts_at','ends_at','location','status','grace_minutes']);
schema_require('session_roster', ['session_id','cadet_id','platoon_id_at_session','formation_id_at_session','eligibility']);
schema_require('attendance', ['id','session_id','cadet_id','status']);
schema_require('attendance_events', ['id','session_id','cadet_id','event_type','source','occurred_at','officer_id']);

$today = date('Y-m-d');
$selectedId = (int)($_GET['schedule_id'] ?? 0);
$counts = [
    'cadets' => (int)$pdo->query('SELECT COUNT(*) FROM cadets WHERE is_active=1 AND archived_at IS NULL')->fetchColumn(),
    'platoons' => (int)$pdo->query('SELECT COUNT(*) FROM platoons WHERE is_active=1')->fetchColumn(),
    'schedules' => (int)$pdo->query('SELECT COUNT(*) FROM training_sessions')->fetchColumn(),
    'records' => (int)$pdo->query('SELECT COUNT(*) FROM attendance')->fetchColumn(),
    'pending_requests' => schema_table_exists('attendance_correction_requests') && schema_column_exists('attendance_correction_requests','status')
        ? (int)$pdo->query("SELECT COUNT(*) FROM attendance_correction_requests WHERE LOWER(status)='pending'")->fetchColumn() : 0,
];

$sessionSelect = "SELECT s.id AS schedule_id,s.title AS activity_name,s.activity_type,
                         s.session_date AS training_date,s.starts_at AS start_time,s.ends_at AS end_time,
                         s.location,s.status AS session_status,s.grace_minutes,
                         GROUP_CONCAT(DISTINCT p.name ORDER BY p.name SEPARATOR ', ') AS platoon_names,
                         COUNT(DISTINCT sr.cadet_id) AS roster_count
                  FROM training_sessions s
                  LEFT JOIN session_roster sr ON sr.session_id=s.id AND sr.eligibility='eligible'
                  LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session";
$todayStmt = $pdo->prepare($sessionSelect . " WHERE s.session_date=:today GROUP BY s.id ORDER BY FIELD(LOWER(s.status),'open','scheduled','closed','cancelled'),s.starts_at");
$todayStmt->execute([':today' => $today]);
$sessionsToday = $todayStmt->fetchAll();
foreach ($sessionsToday as &$sessionRow) $sessionRow['session_status'] = status_label($sessionRow['session_status']);
unset($sessionRow);
if ($selectedId <= 0 && $sessionsToday) $selectedId = (int)$sessionsToday[0]['schedule_id'];
$selected = null;
$totals = ['Present' => 0, 'Late' => 0, 'Absent' => 0, 'Excused' => 0, 'NotRecorded' => 0];
$platoonStats = [];
$formationStats = [];

if ($selectedId > 0) {
    $sel = $pdo->prepare('SELECT id AS schedule_id,title AS activity_name,activity_type,session_date AS training_date,starts_at AS start_time,ends_at AS end_time,location,status AS session_status,grace_minutes FROM training_sessions WHERE id=:id');
    $sel->execute([':id' => $selectedId]);
    $selected = $sel->fetch();
    if ($selected) {
        $selected['session_status'] = status_label($selected['session_status']);
        $t = $pdo->prepare("SELECT COALESCE(a.status,'NotRecorded') AS status,COUNT(*) AS n
                            FROM session_roster sr LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
                            WHERE sr.session_id=:id AND sr.eligibility='eligible' GROUP BY COALESCE(a.status,'NotRecorded')");
        $t->execute([':id' => $selectedId]);
        foreach ($t->fetchAll() as $r) { $key = $r['status'] === 'NotRecorded' ? 'NotRecorded' : status_label($r['status']); if (array_key_exists($key, $totals)) $totals[$key] = (int)$r['n']; }

        $ps = $pdo->prepare("SELECT COALESCE(p.name,'Unassigned') AS platoon_name,COUNT(*) AS cadets,
                                    SUM(CASE WHEN a.status='Present' THEN 1 ELSE 0 END) AS present,
                                    SUM(CASE WHEN a.status='Late' THEN 1 ELSE 0 END) AS late,
                                    SUM(CASE WHEN a.status='Absent' THEN 1 ELSE 0 END) AS absent,
                                    SUM(CASE WHEN a.status='Excused' THEN 1 ELSE 0 END) AS excused,
                                    SUM(CASE WHEN a.id IS NULL THEN 1 ELSE 0 END) AS not_recorded
                             FROM session_roster sr
                             LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
                             LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
                             WHERE sr.session_id=:id AND sr.eligibility='eligible' GROUP BY sr.platoon_id_at_session,p.name ORDER BY p.name");
        $ps->execute([':id' => $selectedId]);
        $platoonStats = $ps->fetchAll();

        $fs = $pdo->prepare("SELECT COALESCE(f.name,'General') AS formation_name,COUNT(*) AS cadets,
                                    SUM(CASE WHEN a.status IN ('Present','Late') THEN 1 ELSE 0 END) AS present,
                                    SUM(CASE WHEN a.status='Absent' THEN 1 ELSE 0 END) AS absent,
                                    SUM(CASE WHEN a.status='Excused' THEN 1 ELSE 0 END) AS excused,
                                    SUM(CASE WHEN a.id IS NULL THEN 1 ELSE 0 END) AS remaining
                             FROM session_roster sr
                             LEFT JOIN formations f ON f.id=sr.formation_id_at_session
                             LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
                             WHERE sr.session_id=:id AND sr.eligibility='eligible' GROUP BY sr.formation_id_at_session,f.name ORDER BY f.name");
        $fs->execute([':id' => $selectedId]);
        $formationStats = $fs->fetchAll();
    }
}

$upcoming = $pdo->prepare($sessionSelect . " WHERE s.session_date>=:today AND s.status<>'Cancelled' GROUP BY s.id ORDER BY s.session_date,s.starts_at LIMIT 6");
$upcoming->execute([':today' => $today]);
$upcomingRows = $upcoming->fetchAll();
foreach ($upcomingRows as &$sessionRow) $sessionRow['session_status'] = status_label($sessionRow['session_status']);
unset($sessionRow);
$recent = $pdo->query("SELECT e.id AS log_id,e.event_type,e.source,e.occurred_at AS recorded_at,
                              c.first_name,c.last_name,c.cadet_number AS student_id,
                              s.title AS activity_name,s.session_date AS training_date,p.name AS platoon_name
                       FROM attendance_events e
                       JOIN cadets c ON c.id=e.cadet_id
                       JOIN training_sessions s ON s.id=e.session_id
                       LEFT JOIN session_roster sr ON sr.session_id=e.session_id AND sr.cadet_id=e.cadet_id
                       LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
                       ORDER BY e.occurred_at DESC,e.id DESC LIMIT 8")->fetchAll();

$stations = [];
if (schema_table_exists('stations') && schema_column_exists('stations','id')) {
    $stationLabel = null;
    foreach (['name','station_name','title','display_name'] as $candidate) if (schema_column_exists('stations',$candidate)) { $stationLabel = $candidate; break; }
    $nameExpr = $stationLabel ? 'st.`' . $stationLabel . '`' : "CONCAT('Station #',u.station_id)";
    $stations = $pdo->query("SELECT u.id AS user_id,u.display_name,u.username,u.station_id,$nameExpr AS station_name,u.is_active,
                                    COUNT(e.id) AS scans,MAX(e.occurred_at) AS last_scan
                             FROM users u LEFT JOIN stations st ON st.id=u.station_id
                             LEFT JOIN attendance_events e ON e.officer_id=u.id AND (" . ($selectedId > 0 ? 'e.session_id=' . $selectedId : '1=1') . ")
                             WHERE u.role='attendance_officer'
                             GROUP BY u.id,u.display_name,u.username,u.station_id,u.is_active" . ($stationLabel ? ",st.`$stationLabel`" : '') . " ORDER BY station_name,u.display_name")->fetchAll();
}

$announcements = [];
if (schema_table_exists('announcements') && schema_column_exists('announcements', 'title')
    && schema_column_exists('announcements', 'priority') && schema_column_exists('announcements', 'created_at')) {
    $annId = schema_column_exists('announcements', 'id') ? 'id' : (schema_column_exists('announcements', 'announcement_id') ? 'announcement_id' : null);
    $bodyColumn = schema_column_exists('announcements', 'body') ? 'body' : (schema_column_exists('announcements', 'message') ? 'message' : null);
    $pubColumn = schema_column_exists('announcements', 'published_at') ? 'published_at' : (schema_column_exists('announcements', 'publish_at') ? 'publish_at' : null);
    if ($annId && $bodyColumn) {
        $publishedWhere = schema_column_exists('announcements', 'is_published') ? 'is_published=1' : (schema_column_exists('announcements', 'status') ? "LOWER(status)='published'" : '0=1');
        $notExpired = schema_column_exists('announcements', 'expires_at') ? '(expires_at IS NULL OR expires_at>NOW())' : '1=1';
        $publishedTime = $pubColumn ? "(`$pubColumn` IS NULL OR `$pubColumn`<=NOW())" : '1=1';
        $announcements = $pdo->query("SELECT `$annId` AS announcement_id,title,`$bodyColumn` AS message,priority"
            . ($pubColumn ? ",`$pubColumn` AS publish_at" : ',NULL AS publish_at')
            . ",created_at FROM announcements WHERE $publishedWhere AND $notExpired AND $publishedTime ORDER BY FIELD(LOWER(priority),'urgent','important','normal'),created_at DESC LIMIT 6")->fetchAll();
        foreach ($announcements as &$announcement) $announcement['priority'] = ucfirst(strtolower((string)$announcement['priority']));
        unset($announcement);
    }
}
$totals['session_roster'] = $selected ? (int)$pdo->query("SELECT COUNT(*) FROM session_roster WHERE session_id=" . (int)$selected['schedule_id'] . " AND eligibility='eligible'")->fetchColumn() : 0;
respond(['success' => true, 'today' => $today, 'counts' => $counts, 'totals' => $totals, 'selected_session' => $selected, 'sessions_today' => $sessionsToday, 'upcoming' => $upcomingRows, 'platoons' => $platoonStats, 'formations' => $formationStats, 'stations' => $stations, 'recent' => $recent, 'announcements' => $announcements]);
