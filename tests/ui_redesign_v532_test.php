<?php
$root = dirname(__DIR__);
$app = file_get_contents($root . '/source-react/src/App.jsx');
$main = file_get_contents($root . '/source-react/src/main.jsx');
$css = file_get_contents($root . '/source-react/src/ui-redesign.css');
$sw = file_get_contents($root . '/source-react/public/service-worker.js');
$checks = [
    'Unified redesign stylesheet is loaded after the ID card print stylesheet' => strpos($main, "import './idcard.css';") < strpos($main, "import './ui-redesign.css';"),
    'Mobile header shows a truthful database/offline-access state' => str_contains($app, 'mobile-db-state') && str_contains($app, 'Offline access') && str_contains($app, "db.ok ? 'Connected' : 'Offline'"),
    'Light theme retains the olive, khaki, and brass design language' => str_contains($css, '--page: #e9e8dc') && str_contains($css, '--brand: #3d5733') && str_contains($css, '--accent: #d4af37'),
    'Dark theme uses desaturated olive surfaces and readable text' => str_contains($css, '--page: #11180f') && str_contains($css, '--ink: #f0eddf'),
    'Phone and tablet navigation is available through 1023px' => str_contains($css, '@media (max-width: 1023px)') && str_contains($css, '.mobile-dock {'),
    'Mobile table cards preserve labels and keep wide content inside the viewport' => str_contains($css, '.table-wrap tbody td::before') && str_contains($css, 'grid-template-columns: repeat(2,minmax(0,1fr))'),
    'Touch controls are at least 44px on phones' => str_contains($css, '.btn, .icon-btn { min-height: 46px; }'),
    'Scanner and result identity have responsive styles' => str_contains($css, '.camera video') && str_contains($css, '.scan-identity-photo'),
    'Landscape and reduced-motion behavior are defined' => str_contains($css, '@media (orientation: landscape)') && str_contains($css, 'prefers-reduced-motion: reduce'),
    'V5.3.3 PWA shell version changes while private photo cache stays stable' => str_contains($sw, "const VERSION = 'adssu-rotc-v533-shell-1'") && str_contains($sw, "const PHOTOS = 'adssu-rotc-v53-shell-2-photos'"),
];
$failed = 0;
foreach ($checks as $name => $ok) {
    echo ($ok ? '[PASS] ' : '[FAIL] ') . $name . PHP_EOL;
    if (!$ok) $failed++;
}
if ($failed > 0) {
    fwrite(STDERR, "$failed V5.3.3 shared UI regression check(s) failed." . PHP_EOL);
    exit(1);
}
echo 'V5.3.3 shared UI regression checks passed.' . PHP_EOL;
