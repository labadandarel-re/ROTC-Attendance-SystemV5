<?php
$root = dirname(__DIR__);
$read = static function (string $relative) use ($root): string {
    $value = file_get_contents($root . '/' . $relative);
    if ($value === false) { fwrite(STDERR, "FAIL: Cannot read {$relative}.\n"); exit(1); }
    return $value;
};

$photos = $read('server/photos.js');
$history = $read('source-react/src/components/CadetPhotoHistory.jsx');

$checks = [
    'Photo archive includes archived history and current cadet photo records' =>
        str_contains($photos, 'FROM cadet_photo_history') &&
        str_contains($photos, 'FROM cadet_photos p JOIN cadets c') &&
        str_contains($photos, 'h.image_data=p.image_data'),
    'Current photo export avoids duplicating a matching archived version' =>
        str_contains($photos, 'WHERE NOT EXISTS (SELECT 1 FROM cadet_photo_history h WHERE h.cadet_id=p.cadet_id AND h.image_data=p.image_data)'),
    'ZIP archive filenames identify the student ID, cadet name, and cadet ID' =>
        str_contains($photos, 'safeFilenamePart(row.student_id') &&
        str_contains($photos, 'safeFilenamePart(row.cadet_name') &&
        str_contains($photos, '-current-'),
    'History screen allows downloading current photo and the complete archive' =>
        str_contains($history, 'downloadCurrentPhoto') &&
        str_contains($history, 'Download current photo') &&
        str_contains($history, 'Download all photos'),
    'Archive download is not disabled merely because this cadet has no prior versions' =>
        !str_contains($history, 'disabled={!photos.length || loading}'),
];

$failed = false;
foreach ($checks as $label => $ok) {
    echo ($ok ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL;
    if (!$ok) $failed = true;
}
if ($failed) exit(1);
echo "Photo archive download source checks passed.\n";
