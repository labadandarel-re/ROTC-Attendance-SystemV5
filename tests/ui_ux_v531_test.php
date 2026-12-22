<?php
$root = dirname(__DIR__);
$app = file_get_contents($root . '/source-react/src/App.jsx');
$html = file_get_contents($root . '/source-react/index.html');
$css = file_get_contents($root . '/source-react/src/index.css');
$sw = file_get_contents($root . '/source-react/public/service-worker.js');
$vite = file_get_contents($root . '/source-react/vite.config.js');
$checks = [
    'React screens are lazy-loaded' => str_contains($app, "lazy(() => import('./components/Scanner.jsx'))") && str_contains($app, "lazy(() => import('./components/Dashboard.jsx'))"),
    'Workspace has a visible Suspense loading state' => str_contains($app, '<Suspense fallback=') && str_contains($app, 'Loading workspace'),
    'Phone navigation is rendered as a labeled navigation landmark' => str_contains($app, 'aria-label="Quick navigation"') && str_contains($app, 'className="mobile-dock-item"'),
    'Phone quick navigation provides a More entry for secondary pages' => str_contains($app, '<span>More</span>') && str_contains($app, 'setMenuOpen(true)'),
    'Quick navigation is role-aware' => str_contains($app, "user.role === 'admin'") && str_contains($app, "user.role === 'attendance_officer'"),
    'Keyboard users can skip to the main content' => str_contains($html, 'class="skip-link" href="#main-content"') && str_contains($app, 'id="main-content" tabIndex="-1"'),
    'Mobile dock uses a small-screen breakpoint and safe-area insets' => str_contains($css, '@media (max-width: 640px)') && str_contains($css, 'env(safe-area-inset-bottom)') && str_contains($css, '.mobile-dock {'),
    'Touch controls meet the 44px minimum in the mobile refinement' => str_contains($css, ".btn, .nav-item, .icon-btn {\n    min-height: 46px;"),
    'Army palette remains defined' => str_contains($css, '--page: #e6e2d3') && str_contains($css, '--side-bg: #151b10') && str_contains($css, '--accent: #d4af37'),
    'Vite emits a build manifest for dynamic chunk discovery' => str_contains($vite, "manifest: 'manifest.json'"),
    'Service worker discovers and caches Vite build chunks' => str_contains($sw, "new URL('manifest.json', APP_ROOT)") && str_contains($sw, 'Object.values(buildManifest)') && str_contains($sw, 'entry.file'),
];
$failed = 0;
foreach ($checks as $name => $ok) {
    echo ($ok ? '[PASS] ' : '[FAIL] ') . $name . PHP_EOL;
    if (!$ok) $failed++;
}
if ($failed > 0) {
    fwrite(STDERR, "$failed UI/UX regression check(s) failed." . PHP_EOL);
    exit(1);
}
echo 'V5.3.1 responsive UI checks passed.' . PHP_EOL;
