<?php

declare(strict_types=1);

// Database checksum of a replay recording instance (PLAN.md 13.2), one SHA-1 per table, as JSON on stdout.
// Run in the instance directory: php checksum.php '<volatile JSON>' (see snapshot/replay/profile.ts).
//   php checksum.php '<volatile JSON>' keep          also copies the database to var/replay-previous.sqlite
//   php checksum.php '<volatile JSON>' diff <tables>  prints the changed rows and columns since that copy

$volatile = json_decode($argv[1] ?? '{}', true, 512, JSON_THROW_ON_ERROR);
$files = glob('var/sqlite/*.sqlite') ?: [];
if ($files === []) {
    fwrite(STDERR, "no SQLite database below var/sqlite\n");
    exit(1);
}
$pdo = new PDO('sqlite:' . $files[0], null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$tables = $pdo->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    ->fetchAll(PDO::FETCH_COLUMN);
$previousFile = 'var/replay-previous.sqlite';
$mode = $argv[2] ?? '';

/** Rows of $table without volatile columns, keyed by uid (or by the row itself when the table has no uid) */
function rowsOf(PDO $pdo, string $table, array $skip): array
{
    $rows = [];
    foreach ($pdo->query('SELECT * FROM "' . $table . '"', PDO::FETCH_ASSOC) as $row) {
        $kept = array_diff_key($row, array_flip($skip));
        ksort($kept);
        $line = json_encode($kept, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
        $rows[isset($row['uid']) ? 'uid ' . $row['uid'] : $line] = $kept;
    }
    return $rows;
}

if ($mode === 'diff') {
    $previous = new PDO('sqlite:' . $previousFile, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $short = static fn($value): string => mb_strimwidth((string)json_encode($value, JSON_INVALID_UTF8_SUBSTITUTE), 0, 80, '…');
    foreach (array_slice($argv, 3) as $table) {
        $skip = $volatile['columns'][$table] ?? [];
        $before = rowsOf($previous, $table, $skip);
        $after = rowsOf($pdo, $table, $skip);
        $lines = [];
        foreach ($after as $id => $row) {
            if (!isset($before[$id])) {
                $lines[] = "+ $id " . $short($row);
                continue;
            }
            foreach ($row as $column => $value) {
                if (($before[$id][$column] ?? null) !== $value) {
                    $lines[] = "~ $id.$column " . $short($before[$id][$column] ?? null) . ' -> ' . $short($value);
                }
            }
        }
        foreach (array_diff_key($before, $after) as $id => $row) {
            $lines[] = "- $id " . $short($row);
        }
        echo $table, ': ', count($lines), " changes\n";
        foreach (array_slice($lines, 0, 8) as $line) {
            echo '  ', $line, "\n";
        }
    }
    exit(0);
}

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
if ($mode === 'keep') {
    @unlink($previousFile);
    $pdo->exec("VACUUM INTO '" . $previousFile . "'");
}
echo json_encode($sums, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT), "\n";
