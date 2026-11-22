<?php

declare(strict_types=1);

// Database checksum of a replay recording instance (PLAN.md 13.2), one SHA-1 per table, as JSON on stdout.
// Run in the instance directory: php checksum.php '<volatile JSON>' (see snapshot/replay/profile.ts).

$volatile = json_decode($argv[1] ?? '{}', true, 512, JSON_THROW_ON_ERROR);
$files = glob('var/sqlite/*.sqlite') ?: [];
if ($files === []) {
    fwrite(STDERR, "no SQLite database below var/sqlite\n");
    exit(1);
}
$pdo = new PDO('sqlite:' . $files[0], null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$tables = $pdo->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    ->fetchAll(PDO::FETCH_COLUMN);
$sums = [];
foreach ($tables as $table) {
    if (str_starts_with($table, 'cache_') || in_array($table, $volatile['tables'] ?? [], true)) {
        continue;
    }
    $skip = $volatile['columns'][$table] ?? [];
    // Row order isn't defined without a key every table has: hash the sorted encoded rows
    $lines = [];
    foreach ($pdo->query('SELECT * FROM "' . $table . '"', PDO::FETCH_ASSOC) as $row) {
        $kept = array_diff_key($row, array_flip($skip));
        ksort($kept);
        $lines[] = json_encode($kept, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
    }
    sort($lines, SORT_STRING);
    $sums[$table] = sha1(implode("\n", $lines));
}
echo json_encode($sums, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT), "\n";
