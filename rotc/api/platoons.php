<?php
require __DIR__ . '/config.php';
$user = require_login('admin');
$pdo = db();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$id = (int)($_GET['id'] ?? 0);
schema_require('platoons', ['id','formation_id','name','description','is_active']);
schema_require('cadets', ['id','platoon_id','is_active','archived_at']);
schema_require('formations', ['id','name','is_active']);

function resolve_formation_id(PDO $pdo, array $body): ?int {
    $candidate = $body['formation_id'] ?? null;
    if ($candidate !== null && $candidate !== '') {
        $formationId = (int)$candidate;
        $st = $pdo->prepare('SELECT id FROM formations WHERE id=:id AND is_active=1 LIMIT 1');
        $st->execute([':id' => $formationId]);
        $value = $st->fetchColumn();
        if (!$value) fail('Selected formation does not exist or is inactive.');
        return (int)$value;
    }
    $name = trim((string)($body['formation_name'] ?? ''));
    if ($name === '' || strcasecmp($name, 'General') === 0) return null;
    $st = $pdo->prepare('SELECT id FROM formations WHERE name=:name AND is_active=1 LIMIT 1');
    $st->execute([':name' => $name]);
    $value = $st->fetchColumn();
    if (!$value) fail('The selected formation name does not match an active record in the Formations table.');
    return (int)$value;
}

if ($method === 'GET') {
    $includeInactive = (($_GET['include_inactive'] ?? '') === '1');
    $st = $pdo->prepare(
        'SELECT p.id AS platoon_id,p.name AS platoon_name,p.formation_id,
                f.name AS formation_name,p.description,p.is_active,
                COUNT(CASE WHEN c.is_active=1 AND c.archived_at IS NULL THEN c.id END) AS cadet_count
         FROM platoons p
         LEFT JOIN formations f ON f.id=p.formation_id
         LEFT JOIN cadets c ON c.platoon_id=p.id
         WHERE (:include_inactive=1 OR p.is_active=1)
         GROUP BY p.id,p.name,p.formation_id,f.name,p.description,p.is_active
         ORDER BY p.name'
    );
    $st->execute([':include_inactive' => $includeInactive ? 1 : 0]);
    respond(['success' => true, 'data' => $st->fetchAll()]);
}

if ($method === 'POST' && ($_GET['action'] ?? '') === 'restore') {
    if ($id <= 0) fail('Missing platoon ID.');
    $st = $pdo->prepare('UPDATE platoons SET is_active=1 WHERE id=:id');
    $st->execute([':id' => $id]);
    if (!$st->rowCount()) fail('Platoon not found or already active.', 404);
    audit_event('platoon_restored', 'platoon', $id);
    respond(['success' => true, 'message' => 'Platoon restored.']);
}

if ($method === 'POST' || $method === 'PUT') {
    $b = body();
    $name = trim((string)($b['platoon_name'] ?? $b['name'] ?? ''));
    $description = trim((string)($b['description'] ?? ''));
    $formationId = resolve_formation_id($pdo, $b);
    if ($name === '' || mb_strlen($name) > 80 || mb_strlen($description) > 255) fail('Enter a platoon name and a description within the allowed length.');
    $dup = $pdo->prepare('SELECT id FROM platoons WHERE name=:name AND id<>:id LIMIT 1');
    $dup->execute([':name' => $name, ':id' => $id]);
    if ($dup->fetchColumn()) fail('A platoon with that name already exists.', 409);
    if ($method === 'POST') {
        $pdo->prepare('INSERT INTO platoons (formation_id,name,description,is_active) VALUES (:formation_id,:name,:description,1)')
            ->execute([':formation_id' => $formationId, ':name' => $name, ':description' => $description === '' ? null : $description]);
        $newId = (int)$pdo->lastInsertId();
        audit_event('platoon_created', 'platoon', $newId, ['name' => $name]);
        respond(['success' => true, 'message' => 'Platoon added.', 'platoon_id' => $newId]);
    }
    if ($id <= 0) fail('Missing platoon ID.');
    $pdo->prepare('UPDATE platoons SET formation_id=:formation_id,name=:name,description=:description WHERE id=:id')
        ->execute([':formation_id' => $formationId, ':name' => $name, ':description' => $description === '' ? null : $description, ':id' => $id]);
    audit_event('platoon_updated', 'platoon', $id, ['name' => $name]);
    respond(['success' => true, 'message' => 'Platoon updated.']);
}

if ($method === 'DELETE') {
    if ($id <= 0) fail('Missing platoon ID.');
    $c = $pdo->prepare('SELECT COUNT(*) FROM cadets WHERE platoon_id=:id AND is_active=1 AND archived_at IS NULL');
    $c->execute([':id' => $id]);
    if ((int)$c->fetchColumn() > 0) fail('This platoon still has active cadets. Transfer or archive them before archiving the platoon.', 409);
    $st = $pdo->prepare('UPDATE platoons SET is_active=0 WHERE id=:id');
    $st->execute([':id' => $id]);
    if (!$st->rowCount()) fail('Platoon not found or already archived.', 404);
    audit_event('platoon_archived', 'platoon', $id);
    respond(['success' => true, 'message' => 'Platoon archived. Existing training and attendance history is preserved.']);
}

fail('Unsupported request.', 405);
