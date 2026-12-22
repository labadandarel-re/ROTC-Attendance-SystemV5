<?php
require __DIR__ . '/config.php';
$user = require_login();
$pdo = db();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$isAdmin = ($user['role'] ?? '') === 'admin';
$id = (int)($_GET['id'] ?? 0);

function announcement_schema(PDO $pdo): array {
    schema_require('announcements', ['title', 'priority', 'created_by', 'created_at']);
    schema_require('announcement_formations', ['announcement_id', 'formation_id']);
    schema_require('announcement_cadets', ['announcement_id', 'cadet_id']);
    $pdo->exec("CREATE TABLE IF NOT EXISTS announcement_platoons (announcement_id BIGINT UNSIGNED NOT NULL, platoon_id BIGINT UNSIGNED NOT NULL, PRIMARY KEY (announcement_id,platoon_id), KEY idx_announcement_platoons_platoon (platoon_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    schema_require('announcement_reads', ['announcement_id', 'cadet_id']);
    schema_require('cadets', ['id', 'cadet_number', 'first_name', 'last_name', 'platoon_id', 'is_active', 'archived_at']);
    schema_require('platoons', ['id', 'formation_id', 'name']);
    schema_require('formations', ['id', 'name', 'is_active']);
    schema_require('users', ['id', 'username']);

    $pk = schema_column_exists('announcements', 'id') ? 'id' : (schema_column_exists('announcements', 'announcement_id') ? 'announcement_id' : null);
    $message = schema_column_exists('announcements', 'body') ? 'body' : (schema_column_exists('announcements', 'message') ? 'message' : null);
    $publish = schema_column_exists('announcements', 'published_at') ? 'published_at' : (schema_column_exists('announcements', 'publish_at') ? 'publish_at' : null);
    $publishedFlag = schema_column_exists('announcements', 'is_published') ? 'is_published' : null;
    $status = schema_column_exists('announcements', 'status') ? 'status' : null;
    if (!$pk || !$message || (!$publishedFlag && !$status)) {
        fail('The announcements table does not match the supported schema. No announcement data was changed. Check INFORMATION_SCHEMA for the id, body/message, and publication fields.', 409);
    }
    return [
        'id' => $pk,
        'message' => $message,
        'publish' => $publish,
        'expires' => schema_column_exists('announcements', 'expires_at') ? 'expires_at' : null,
        'is_published' => $publishedFlag,
        'status' => $status,
        'updated_at' => schema_column_exists('announcements', 'updated_at') ? 'updated_at' : null,
        'updated_by' => schema_column_exists('announcements', 'updated_by') ? 'updated_by' : null,
        'archived_at' => schema_column_exists('announcements', 'archived_at') ? 'archived_at' : null,
        'is_archived' => schema_column_exists('announcements', 'is_archived') ? 'is_archived' : null,
        'can_archive' => $status !== null || schema_column_exists('announcements', 'archived_at') || schema_column_exists('announcements', 'is_archived'),
    ];
}

function announcement_datetime($value, string $fieldName): ?string {
    $value = trim((string)$value);
    if ($value === '') return null;
    $value = str_replace('T', ' ', $value);
    if (preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/', $value)) $value .= ':00';
    $date = DateTime::createFromFormat('Y-m-d H:i:s', $value, new DateTimeZone('Asia/Manila'));
    if (!$date || $date->format('Y-m-d H:i:s') !== $value) fail($fieldName . ' is not a valid date and time.');
    return $date->format('Y-m-d H:i:s');
}

function announcement_status_expr(array $schema): string {
    if ($schema['status']) {
        $status = 'a.`' . $schema['status'] . '`';
        return "CASE WHEN LOWER($status) = 'archived' THEN 'Archived' WHEN LOWER($status) = 'published' THEN 'Published' WHEN LOWER($status) = 'scheduled' THEN 'Scheduled' ELSE 'Draft' END";
    }
    $flag = 'a.`' . $schema['is_published'] . '`';
    $publish = $schema['publish'] ? 'a.`' . $schema['publish'] . '`' : 'NULL';
    return "CASE WHEN $flag = 0 THEN 'Draft' WHEN $publish IS NOT NULL AND $publish > NOW() THEN 'Scheduled' ELSE 'Published' END";
}

function announcement_audience_expr(array $schema): string {
    $pk = 'a.`' . $schema['id'] . '`';
    return "CASE
        WHEN EXISTS (SELECT 1 FROM announcement_cadets acx WHERE acx.announcement_id = $pk) THEN 'cadets'
        WHEN EXISTS (SELECT 1 FROM announcement_platoons apx WHERE apx.announcement_id = $pk) THEN 'platoons'
        WHEN EXISTS (SELECT 1 FROM announcement_formations afx WHERE afx.announcement_id = $pk) THEN 'formations'
        ELSE 'all' END";
}

function announcement_access_sql(array $schema, string $announcementAlias = 'a', string $cadetAlias = 'c', string $platoonAlias = 'p'): string {
    $pk = $announcementAlias . '.`' . $schema['id'] . '`';
    return "(
        (NOT EXISTS (SELECT 1 FROM announcement_formations af0 WHERE af0.announcement_id = $pk)
         AND NOT EXISTS (SELECT 1 FROM announcement_platoons ap0 WHERE ap0.announcement_id = $pk)
         AND NOT EXISTS (SELECT 1 FROM announcement_cadets ac0 WHERE ac0.announcement_id = $pk))
        OR EXISTS (SELECT 1 FROM announcement_cadets ac1 WHERE ac1.announcement_id = $pk AND ac1.cadet_id = $cadetAlias.id)
        OR EXISTS (SELECT 1 FROM announcement_platoons ap1 WHERE ap1.announcement_id = $pk AND ap1.platoon_id = $platoonAlias.id)
        OR EXISTS (SELECT 1 FROM announcement_formations af1 WHERE af1.announcement_id = $pk AND af1.formation_id = $platoonAlias.formation_id)
    )";
}

function announcement_map_fields(array $row, array $schema): array {
    $row['announcement_id'] = (int)$row['announcement_id'];
    $row['priority'] = ucfirst(strtolower((string)($row['priority'] ?? 'normal')));
    $row['audience_type'] = $row['audience_type'] ?? 'all';
    $row['can_archive'] = (bool)$schema['can_archive'];
    return $row;
}

$schema = announcement_schema($pdo);
$pk = $schema['id'];
$messageCol = $schema['message'];
$publishCol = $schema['publish'];
$expiresCol = $schema['expires'];
$statusExpr = announcement_status_expr($schema);
$audienceExpr = announcement_audience_expr($schema);
$accessExpr = announcement_access_sql($schema);

if ($method === 'GET' && !$isAdmin) {
    $cadetId = (int)($user['cadet_id'] ?? 0);
    if ($cadetId <= 0) fail('Your account is not linked to a cadet record.', 403);
    $publishFilter = $publishCol ? "(a.`$publishCol` IS NULL OR a.`$publishCol` <= NOW())" : '1=1';
    $expiresFilter = $expiresCol ? "(a.`$expiresCol` IS NULL OR a.`$expiresCol` > NOW())" : '1=1';
    $publishedFilter = $schema['is_published'] ? "a.`{$schema['is_published']}` = 1" : "LOWER(a.`{$schema['status']}`) = 'published'";
    $archiveFilter = $schema['archived_at'] ? 'a.`archived_at` IS NULL' : ($schema['is_archived'] ? 'a.`is_archived` = 0' : '1=1');
    $sql = "SELECT a.`$pk` AS announcement_id, a.title, a.`$messageCol` AS message, a.priority,
                   " . ($publishCol ? "a.`$publishCol`" : 'NULL') . " AS publish_at,
                   " . ($expiresCol ? "a.`$expiresCol`" : 'NULL') . " AS expires_at,
                   a.created_at, COALESCE(u.display_name, u.username, 'Admin / S1 Personnel') AS author,
                   CASE WHEN ar.announcement_id IS NULL THEN 0 ELSE 1 END AS is_read,
                   ar.read_at, $statusExpr AS status, $audienceExpr AS audience_type,
                   CASE WHEN $audienceExpr = 'all' THEN 'All cadets'
                        WHEN $audienceExpr = 'formations' THEN 'Your formation'
                        WHEN $audienceExpr = 'platoons' THEN 'Your platoon'
                        ELSE 'For you' END AS audience_label
            FROM announcements a
            LEFT JOIN users u ON u.id = a.created_by
            LEFT JOIN announcement_reads ar ON ar.announcement_id = a.`$pk` AND ar.cadet_id = :cadet_read
            JOIN cadets c ON c.id = :cadet_join
            LEFT JOIN platoons p ON p.id = c.platoon_id
            WHERE $publishedFilter AND $archiveFilter AND $publishFilter AND $expiresFilter
              AND c.is_active = 1 AND c.archived_at IS NULL AND $accessExpr
            ORDER BY FIELD(LOWER(a.priority), 'urgent', 'important', 'normal'), " . ($publishCol ? "a.`$publishCol` DESC," : '') . ' a.created_at DESC';
    $stmt = $pdo->prepare($sql);
    $stmt->execute([':cadet_read' => $cadetId, ':cadet_join' => $cadetId]);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$row) $row = announcement_map_fields($row, $schema);
    unset($row);
    respond(['success' => true, 'data' => $rows]);
}

if ($method === 'POST' && !$isAdmin && ($_GET['action'] ?? '') === 'read') {
    if ($id <= 0) fail('Missing announcement ID.');
    $cadetId = (int)($user['cadet_id'] ?? 0);
    if ($cadetId <= 0) fail('Your account is not linked to a cadet record.', 403);
    $publishedFilter = $schema['is_published'] ? "a.`{$schema['is_published']}` = 1" : "LOWER(a.`{$schema['status']}`) = 'published'";
    $publishFilter = $publishCol ? "(a.`$publishCol` IS NULL OR a.`$publishCol` <= NOW())" : '1=1';
    $expiresFilter = $expiresCol ? "(a.`$expiresCol` IS NULL OR a.`$expiresCol` > NOW())" : '1=1';
    $check = $pdo->prepare("SELECT a.`$pk` FROM announcements a JOIN cadets c ON c.id = :cid LEFT JOIN platoons p ON p.id = c.platoon_id WHERE a.`$pk` = :aid AND c.is_active = 1 AND c.archived_at IS NULL AND $publishedFilter AND $publishFilter AND $expiresFilter AND $accessExpr LIMIT 1");
    $check->execute([':cid' => $cadetId, ':aid' => $id]);
    if (!$check->fetchColumn()) fail('Announcement is not available to this account.', 404);
    if (schema_column_exists('announcement_reads', 'read_at')) {
        $pdo->prepare('INSERT IGNORE INTO announcement_reads (announcement_id, cadet_id, read_at) VALUES (:aid, :cid, NOW())')->execute([':aid' => $id, ':cid' => $cadetId]);
    } else {
        $pdo->prepare('INSERT IGNORE INTO announcement_reads (announcement_id, cadet_id) VALUES (:aid, :cid)')->execute([':aid' => $id, ':cid' => $cadetId]);
    }
    respond(['success' => true, 'message' => 'Announcement marked as read.']);
}

if ($method === 'GET' && $isAdmin) {
    $base = $pdo->query("SELECT a.`$pk` AS announcement_id, a.title, a.`$messageCol` AS message, a.priority,
                                " . ($publishCol ? "a.`$publishCol`" : 'NULL') . " AS publish_at,
                                " . ($expiresCol ? "a.`$expiresCol`" : 'NULL') . " AS expires_at,
                                a.created_at, $statusExpr AS status, $audienceExpr AS audience_type
                         FROM announcements a ORDER BY a.created_at DESC LIMIT 250")->fetchAll();
    $recipientSql = "SELECT COUNT(DISTINCT c.id) FROM announcements a JOIN cadets c ON 1=1 LEFT JOIN platoons p ON p.id = c.platoon_id WHERE a.`$pk` = :id AND c.is_active = 1 AND c.archived_at IS NULL AND $accessExpr";
    $readSql = "SELECT COUNT(DISTINCT r.cadet_id) FROM announcement_reads r JOIN cadets c ON c.id = r.cadet_id LEFT JOIN platoons p ON p.id = c.platoon_id JOIN announcements a ON a.`$pk` = r.announcement_id WHERE a.`$pk` = :id AND c.is_active = 1 AND c.archived_at IS NULL AND $accessExpr";
    $recipientStmt = $pdo->prepare($recipientSql);
    $readStmt = $pdo->prepare($readSql);
    $formCountStmt = $pdo->prepare('SELECT COUNT(*) FROM announcement_formations WHERE announcement_id = :id');
    $platoonCountStmt = $pdo->prepare('SELECT COUNT(*) FROM announcement_platoons WHERE announcement_id = :id');
    $cadetCountStmt = $pdo->prepare('SELECT COUNT(*) FROM announcement_cadets WHERE announcement_id = :id');
    foreach ($base as &$row) {
        $row = announcement_map_fields($row, $schema);
        $recipientStmt->execute([':id' => (int)$row['announcement_id']]);
        $row['recipient_count'] = (int)$recipientStmt->fetchColumn();
        $readStmt->execute([':id' => (int)$row['announcement_id']]);
        $row['read_count'] = (int)$readStmt->fetchColumn();
        $formCountStmt->execute([':id' => (int)$row['announcement_id']]);
        $row['formation_count'] = (int)$formCountStmt->fetchColumn();
        $platoonCountStmt->execute([':id' => (int)$row['announcement_id']]);
        $row['platoon_count'] = (int)$platoonCountStmt->fetchColumn();
        $cadetCountStmt->execute([':id' => (int)$row['announcement_id']]);
        $row['individual_count'] = (int)$cadetCountStmt->fetchColumn();
    }
    unset($row);
    if ($id > 0) {
        $detailStmt = $pdo->prepare("SELECT a.`$pk` AS announcement_id, a.title, a.`$messageCol` AS message, a.priority,
                                            " . ($publishCol ? "a.`$publishCol`" : 'NULL') . " AS publish_at,
                                            " . ($expiresCol ? "a.`$expiresCol`" : 'NULL') . " AS expires_at,
                                            a.created_at, $statusExpr AS status, $audienceExpr AS audience_type
                                     FROM announcements a WHERE a.`$pk` = :id");
        $detailStmt->execute([':id' => $id]);
        $detail = $detailStmt->fetch();
        if (!$detail) fail('Announcement not found.', 404);
        $detail = announcement_map_fields($detail, $schema);
        $f = $pdo->prepare('SELECT formation_id FROM announcement_formations WHERE announcement_id = :id ORDER BY formation_id');
        $f->execute([':id' => $id]);
        $detail['formation_ids'] = array_map('intval', array_column($f->fetchAll(), 'formation_id'));
        $c = $pdo->prepare('SELECT cadet_id FROM announcement_cadets WHERE announcement_id = :id ORDER BY cadet_id');
        $c->execute([':id' => $id]);
        $detail['cadet_ids'] = array_map('intval', array_column($c->fetchAll(), 'cadet_id'));
        $p = $pdo->prepare('SELECT platoon_id FROM announcement_platoons WHERE announcement_id = :id ORDER BY platoon_id');
        $p->execute([':id' => $id]);
        $detail['platoon_ids'] = array_map('intval', array_column($p->fetchAll(), 'platoon_id'));
        $readerSql = "SELECT r.read_at, c.cadet_number AS student_id, c.first_name, c.last_name, p.name AS platoon_name
                      FROM announcement_reads r JOIN cadets c ON c.id = r.cadet_id
                      LEFT JOIN platoons p ON p.id = c.platoon_id
                      JOIN announcements a ON a.`$pk` = r.announcement_id
                      WHERE r.announcement_id = :id AND c.is_active = 1 AND c.archived_at IS NULL AND $accessExpr
                      ORDER BY r.read_at DESC";
        $readers = $pdo->prepare($readerSql);
        $readers->execute([':id' => $id]);
        $detail['readers'] = $readers->fetchAll();
        $counts = array_values(array_filter($base, static fn($row) => (int)$row['announcement_id'] === $id));
        if ($counts) {
            $detail['recipient_count'] = $counts[0]['recipient_count'];
            $detail['read_count'] = $counts[0]['read_count'];
            $detail['formation_count'] = $counts[0]['formation_count'];
            $detail['individual_count'] = $counts[0]['individual_count'];
        }
        respond(['success' => true, 'data' => $detail]);
    }
    respond(['success' => true, 'data' => $base, 'archive_supported' => (bool)$schema['can_archive']]);
}

if ($method === 'POST' && $isAdmin && ($_GET['action'] ?? '') === 'archive') {
    if ($id <= 0) fail('Missing announcement ID.');
    if ($schema['status']) {
        $pdo->prepare("UPDATE announcements SET `{$schema['status']}` = 'Archived' WHERE `$pk` = :id")->execute([':id' => $id]);
    } elseif ($schema['archived_at']) {
        $pdo->prepare("UPDATE announcements SET archived_at = NOW() WHERE `$pk` = :id")->execute([':id' => $id]);
    } elseif ($schema['is_archived']) {
        $pdo->prepare("UPDATE announcements SET is_archived = 1 WHERE `$pk` = :id")->execute([':id' => $id]);
    } else {
        fail('The existing announcements schema has no archive field. The application will not delete the announcement or invent an archive column.', 409);
    }
    audit_event('announcement_archived', 'announcement', $id);
    respond(['success' => true, 'message' => 'Announcement archived.']);
}

if (($method === 'POST' || $method === 'PUT') && $isAdmin) {
    $payload = body();
    $title = trim((string)($payload['title'] ?? ''));
    $message = trim((string)($payload['message'] ?? $payload['body'] ?? ''));
    $priority = strtolower((string)($payload['priority'] ?? 'normal'));
    $audience = (string)($payload['audience_type'] ?? 'all');
    $status = (string)($payload['status'] ?? 'Published');
    $formationIds = array_values(array_unique(array_filter(array_map('intval', (array)($payload['formation_ids'] ?? [])), static fn($value) => $value > 0)));
    $platoonIds = array_values(array_unique(array_filter(array_map('intval', (array)($payload['platoon_ids'] ?? [])), static fn($value) => $value > 0)));
    if ($audience === 'formations' && !$formationIds && $platoonIds) { $audience = 'platoons'; }
    $cadetIds = array_values(array_unique(array_filter(array_map('intval', (array)($payload['cadet_ids'] ?? [])), static fn($value) => $value > 0)));
    $publishAt = announcement_datetime($payload['publish_at'] ?? '', 'Publication date');
    $expiresAt = announcement_datetime($payload['expires_at'] ?? '', 'Expiration date');
    if ($title === '' || mb_strlen($title) > 180) fail('Enter an announcement title up to 180 characters.');
    if ($message === '' || mb_strlen($message) > 10000) fail('Enter an announcement message up to 10,000 characters.');
    if (!in_array($priority, ['normal', 'important', 'urgent'], true)) fail('Select a valid priority.');
    if (!in_array($audience, ['all', 'formations', 'platoons', 'cadets'], true)) fail('Select a valid audience.');
    if (!in_array($status, ['Draft', 'Scheduled', 'Published'], true)) fail('Select Draft, Scheduled, or Published.');
    if ($audience === 'formations' && !$formationIds) fail('Select at least one formation.');
    if ($audience === 'platoons' && !$platoonIds) fail('Select at least one platoon.');
    if ($audience === 'cadets' && !$cadetIds) fail('Select at least one cadet.');
    if ($publishAt && $expiresAt && $expiresAt <= $publishAt) fail('Expiration must be later than publication.');
    if ($status === 'Scheduled' && !$publishAt) fail('Set a publication date for a scheduled announcement.');
    if ($status === 'Published' && $publishAt && $publishAt > date('Y-m-d H:i:s')) fail('The publication date is in the future. Choose Scheduled instead.');

    if ($formationIds) {
        $marks = implode(',', array_fill(0, count($formationIds), '?'));
        $check = $pdo->prepare("SELECT COUNT(*) FROM formations WHERE is_active = 1 AND id IN ($marks)");
        $check->execute($formationIds);
        if ((int)$check->fetchColumn() !== count($formationIds)) fail('One or more selected formations are inactive or unavailable.');
    }
    if ($platoonIds) {
        $marks = implode(',', array_fill(0, count($platoonIds), '?'));
        $check = $pdo->prepare("SELECT COUNT(*) FROM platoons WHERE is_active = 1 AND id IN ($marks)");
        $check->execute($platoonIds);
        if ((int)$check->fetchColumn() !== count($platoonIds)) fail('One or more selected platoons are inactive or unavailable.');
    }
    if ($cadetIds) {
        $marks = implode(',', array_fill(0, count($cadetIds), '?'));
        $check = $pdo->prepare("SELECT COUNT(*) FROM cadets WHERE is_active = 1 AND archived_at IS NULL AND id IN ($marks)");
        $check->execute($cadetIds);
        if ((int)$check->fetchColumn() !== count($cadetIds)) fail('One or more selected cadets are inactive or unavailable.');
    }

    $publishedAtValue = $status === 'Draft' ? null : ($publishAt ?: date('Y-m-d H:i:s'));
    $isPublished = $status !== 'Draft';
    $pdo->beginTransaction();
    try {
        $values = [
            'title' => $title,
            $messageCol => $message,
            'priority' => $priority,
        ];
        if ($publishCol) $values[$publishCol] = $publishedAtValue;
        if ($expiresCol) $values[$expiresCol] = $expiresAt;
        if ($schema['is_published']) $values[$schema['is_published']] = $isPublished ? 1 : 0;
        if ($schema['status']) $values[$schema['status']] = $status;
        if ($schema['updated_by']) $values[$schema['updated_by']] = (int)$user['user_id'];
        if ($schema['updated_at']) $values[$schema['updated_at']] = date('Y-m-d H:i:s');

        if ($method === 'POST') {
            $values['created_by'] = (int)$user['user_id'];
            $columns = array_keys($values);
            $sqlColumns = implode(',', array_map(static fn($column) => '`' . $column . '`', $columns));
            $placeholders = implode(',', array_map(static fn($index) => ':v' . $index, array_keys($columns)));
            $insert = $pdo->prepare('INSERT INTO announcements (' . $sqlColumns . ') VALUES (' . $placeholders . ')');
            $params = [];
            foreach ($columns as $index => $column) $params[':v' . $index] = $values[$column];
            $insert->execute($params);
            $newId = (int)$pdo->lastInsertId();
        } else {
            if ($id <= 0) fail('Missing announcement ID.');
            $exists = $pdo->prepare("SELECT `$pk` FROM announcements WHERE `$pk` = :id FOR UPDATE");
            $exists->execute([':id' => $id]);
            if (!$exists->fetchColumn()) fail('Announcement not found.', 404);
            $sets = [];
            $params = [':id' => $id];
            foreach ($values as $column => $value) {
                $sets[] = '`' . $column . '` = :' . $column;
                $params[':' . $column] = $value;
            }
            $pdo->prepare('UPDATE announcements SET ' . implode(', ', $sets) . " WHERE `$pk` = :id")->execute($params);
            $newId = $id;
            $pdo->prepare('DELETE FROM announcement_formations WHERE announcement_id = :id')->execute([':id' => $newId]);
            $pdo->prepare('DELETE FROM announcement_platoons WHERE announcement_id = :id')->execute([':id' => $newId]);
            $pdo->prepare('DELETE FROM announcement_cadets WHERE announcement_id = :id')->execute([':id' => $newId]);
        }
        if ($audience === 'formations') {
            $insertFormation = $pdo->prepare('INSERT INTO announcement_formations (announcement_id, formation_id) VALUES (:announcement_id, :formation_id)');
            foreach ($formationIds as $formationId) $insertFormation->execute([':announcement_id' => $newId, ':formation_id' => $formationId]);
        } elseif ($audience === 'platoons') {
            $insertPlatoon = $pdo->prepare('INSERT INTO announcement_platoons (announcement_id, platoon_id) VALUES (:announcement_id, :platoon_id)');
            foreach ($platoonIds as $platoonId) $insertPlatoon->execute([':announcement_id' => $newId, ':platoon_id' => $platoonId]);
        } elseif ($audience === 'cadets') {
            $insertCadet = $pdo->prepare('INSERT INTO announcement_cadets (announcement_id, cadet_id) VALUES (:announcement_id, :cadet_id)');
            foreach ($cadetIds as $cadetId) $insertCadet->execute([':announcement_id' => $newId, ':cadet_id' => $cadetId]);
        }
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
    audit_event($method === 'POST' ? 'announcement_created' : 'announcement_updated', 'announcement', $newId, ['title' => $title, 'audience' => $audience, 'priority' => $priority]);
    respond(['success' => true, 'message' => $method === 'POST' ? 'Announcement saved.' : 'Announcement updated.', 'announcement_id' => $newId]);
}
fail('Unsupported request.', 405);
