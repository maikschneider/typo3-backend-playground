<?php

declare(strict_types=1);

namespace Tbp\Fixture\Command;

use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputArgument;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use TYPO3\CMS\Core\Database\ConnectionPool;

/**
 * What the snapshot job needs to record edit forms (catalog/vNN/formengine/): the processed TCA of a table and
 * the uid of its first record. With --create, the fixture table gets its record first, with a uid that is easy
 * to tell from other numbers in the recorded markup.
 */
#[AsCommand('tbp-fixture:record', 'Print the TCA and the first record uid of a table as JSON')]
final class RecordCommand extends Command
{
    public const FIXTURE_TABLE = 'tx_tbpfixture_item';
    public const FIXTURE_UID = 4711;

    public function __construct(private readonly ConnectionPool $connectionPool)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addArgument('table', InputArgument::REQUIRED);
        $this->addOption('create', null, null, 'Create the fixture record');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $table = (string)$input->getArgument('table');
        if (!isset($GLOBALS['TCA'][$table])) {
            $output->writeln(sprintf('Unknown table "%s"', $table));
            return Command::FAILURE;
        }
        $connection = $this->connectionPool->getConnectionForTable($table);
        if ($input->getOption('create') && $table === self::FIXTURE_TABLE) {
            $connection->insert($table, [
                'uid' => self::FIXTURE_UID,
                'pid' => 0,
                'title' => 'First item',
                'description' => "Two lines\nof text",
                'featured' => 1,
                'category' => 'event',
                // 2027-01-01 00:00:00 UTC
                'release' => 1798761600,
                'link' => 'https://typo3.org',
            ]);
        }
        $queryBuilder = $connection->createQueryBuilder();
        $queryBuilder->select('uid')->from($table)->orderBy('uid');
        $languageField = $GLOBALS['TCA'][$table]['ctrl']['languageField'] ?? '';
        if ($languageField !== '') {
            $queryBuilder->where($queryBuilder->expr()->eq($languageField, 0));
        }
        $uid = $queryBuilder
            ->setMaxResults(1)
            ->executeQuery()
            ->fetchOne();
        $output->writeln((string)json_encode(['uid' => $uid === false ? null : (int)$uid, 'tca' => $GLOBALS['TCA'][$table]]));
        return Command::SUCCESS;
    }
}
