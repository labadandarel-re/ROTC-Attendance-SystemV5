<?php
/** Build a parameterized search across the active v3 cadet identity fields. */
function append_cadet_search_filter($sql, $params, $query, $alias = 'c') {
    $alias = preg_match('/^[A-Za-z][A-Za-z0-9_]*$/', (string)$alias) ? $alias : 'c';
    $query = trim(str_replace("\xC2\xA0", ' ', (string)$query));
    if ($query === '') return [$sql, $params];
    $normalized = preg_replace('/[,;]+/u', ' ', $query);
    $tokens = preg_split('/\s+/u', trim((string)$normalized), -1, PREG_SPLIT_NO_EMPTY);
    foreach (array_slice($tokens ?: [], 0, 8) as $index => $token) {
        $escaped = strtr(trim((string)$token), ['!' => '!!', '%' => '!%', '_' => '!_']);
        if ($escaped === '') continue;
        $fields = [
            $alias . '.cadet_number', $alias . '.first_name', $alias . '.middle_name', $alias . '.last_name',
            "CONCAT_WS(' ', {$alias}.first_name, {$alias}.middle_name, {$alias}.last_name)",
            "CONCAT_WS(' ', {$alias}.last_name, {$alias}.first_name, {$alias}.middle_name)",
        ];
        $parts = [];
        foreach ($fields as $fieldIndex => $field) {
            $placeholder = ':cadet_search_' . $index . '_' . $fieldIndex;
            $parts[] = $field . ' LIKE ' . $placeholder . " ESCAPE '!'
";
            $params[$placeholder] = '%' . $escaped . '%';
        }
        $sql .= ' AND (' . implode(' OR ', $parts) . ')';
    }
    return [$sql, $params];
}
