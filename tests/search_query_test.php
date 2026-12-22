<?php
require_once __DIR__ . '/../rotc/api/search.php';

$base = 'SELECT c.id FROM cadets c WHERE 1 = 1';
[$sql, $params] = append_cadet_search_filter($base, [], 'Dela Cruz, Juan');
if (substr_count($sql, " ESCAPE '!'") !== 18 || substr_count($sql, ' AND (') !== 3) {
    fwrite(STDERR, "FAIL: all V3 cadet identity tokens must be required matches across six identity fields.\n");
    exit(1);
}
if (($params[':cadet_search_0_0'] ?? '') !== '%Dela%'
    || ($params[':cadet_search_1_0'] ?? '') !== '%Cruz%'
    || ($params[':cadet_search_2_0'] ?? '') !== '%Juan%') {
    fwrite(STDERR, "FAIL: comma-separated full-name tokens were not normalized.\n");
    exit(1);
}
[$idSql, $idParams] = append_cadet_search_filter($base, [], '2026-0001');
if (strpos($idSql, 'c.cadet_number LIKE :cadet_search_0_0') === false || ($idParams[':cadet_search_0_0'] ?? '') !== '%2026-0001%') {
    fwrite(STDERR, "FAIL: Student ID search must use V3 cadets.cadet_number.\n");
    exit(1);
}
[, $wildcardParams] = append_cadet_search_filter($base, [], 'A%_B');
if (($wildcardParams[':cadet_search_0_0'] ?? '') !== '%A!%!_B%') {
    fwrite(STDERR, "FAIL: SQL LIKE wildcard characters were not escaped.\n");
    exit(1);
}
[$emptySql, $emptyParams] = append_cadet_search_filter($base, [], '   ');
if ($emptySql !== $base || $emptyParams !== []) {
    fwrite(STDERR, "FAIL: empty search should not add a filter.\n");
    exit(1);
}
echo "V3 cadet name and Student ID search tests passed.\n";
