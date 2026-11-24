<?php

declare(strict_types=1);

/*
 * Imports the curated demo site (snapshot/replay/demo/site.json, PLAN.md 13.2 / D13-2) into the replay instance with
 * DataHandler, as an editor would create it: pages, content with images, a TypoScript record, redirects, an editor
 * group with two users, and the site configuration. Run from the instance directory:
 *
 *   php snapshot/replay/demo.php <site.json> <images dir>
 *
 * Prints the root page uid. Refuses to run twice (the root page title must not exist yet).
 */

use TYPO3\CMS\Core\Authentication\CommandLineUserAuthentication;
use TYPO3\CMS\Core\Configuration\SiteWriter;
use TYPO3\CMS\Core\Core\Bootstrap;
use TYPO3\CMS\Core\Core\SystemEnvironmentBuilder;
use TYPO3\CMS\Core\Crypto\Random;
use TYPO3\CMS\Core\Database\ConnectionPool;
use TYPO3\CMS\Core\DataHandling\DataHandler;
use TYPO3\CMS\Core\Localization\LanguageServiceFactory;
use TYPO3\CMS\Core\Resource\Enum\DuplicationBehavior;
use TYPO3\CMS\Core\Resource\StorageRepository;
use TYPO3\CMS\Core\Utility\GeneralUtility;

[$script, $definitionFile, $imageDir] = $argv + [null, null, null];
if ($definitionFile === null || $imageDir === null) {
    fwrite(STDERR, "usage: php demo.php <site.json> <images dir>\n");
    exit(2);
}
$definition = json_decode((string)file_get_contents($definitionFile), true, 512, JSON_THROW_ON_ERROR);

$classLoader = require getcwd() . '/vendor/autoload.php';
SystemEnvironmentBuilder::run(1, SystemEnvironmentBuilder::REQUESTTYPE_CLI);
$container = Bootstrap::init($classLoader);
Bootstrap::initializeBackendUser(CommandLineUserAuthentication::class);
$GLOBALS['BE_USER']->authenticate();
$GLOBALS['LANG'] = $container->get(LanguageServiceFactory::class)->createFromUserPreferences($GLOBALS['BE_USER']);

$root = $definition['pages'][0]['title'];
$existing = GeneralUtility::makeInstance(ConnectionPool::class)->getConnectionForTable('pages')
    ->count('uid', 'pages', ['pid' => 0, 'title' => $root, 'deleted' => 0]);
if ($existing > 0) {
    fwrite(STDERR, "the demo site '$root' exists already\n");
    exit(1);
}

$process = static function (array $data): DataHandler {
    $handler = GeneralUtility::makeInstance(DataHandler::class);
    $handler->start($data, []);
    $handler->process_datamap();
    if ($handler->errorLog !== []) {
        fwrite(STDERR, implode("\n", $handler->errorLog) . "\n");
        exit(1);
    }
    return $handler;
};

// Images: copied into fileadmin/riverside-cycles/ and indexed by FAL
$storage = GeneralUtility::makeInstance(StorageRepository::class)->getDefaultStorage();
$folderName = $definition['site']['identifier'];
$folder = $storage->hasFolder($folderName) ? $storage->getFolder($folderName) : $storage->createFolder($folderName);
$files = [];
foreach (glob(rtrim($imageDir, '/') . '/*.jpg') as $image) {
    $files[basename($image)] = $storage->addFile($image, $folder, basename($image), DuplicationBehavior::REPLACE, false)
        ->getUid();
}

// Pages and content. DataHandler puts a record with a positive pid first on its page: create siblings last to first.
$data = ['pages' => [], 'tt_content' => [], 'sys_file_reference' => []];
$counter = 0;
$id = static function () use (&$counter): string {
    return 'NEW' . (++$counter);
};
$addPage = static function (array $page, string|int $pid) use (&$addPage, &$data, $id, $files): string {
    $pageId = $id();
    $data['pages'][$pageId] = ['pid' => $pid, 'title' => $page['title'], 'hidden' => 0] + ($page['fields'] ?? []);
    foreach (array_reverse($page['content'] ?? []) as $content) {
        $images = $content['images'] ?? [];
        unset($content['images']);
        if (($content['pages'] ?? null) === 'self') {
            $content['pages'] = $pageId;
        }
        $contentId = $id();
        $references = [];
        foreach ($images as $image) {
            if (!isset($files[$image])) {
                fwrite(STDERR, "image $image is not in the images folder\n");
                exit(1);
            }
            $referenceId = $id();
            $field = $content['CType'] === 'textpic' ? 'image' : 'assets';
            $data['sys_file_reference'][$referenceId] = [
                'pid' => $pageId,
                'uid_local' => $files[$image],
                'uid_foreign' => $contentId,
                'tablenames' => 'tt_content',
                'fieldname' => $field,
            ];
            $references[$field][] = $referenceId;
        }
        $data['tt_content'][$contentId] = ['pid' => $pageId, 'colPos' => 0, 'hidden' => 0] + $content
            + array_map(static fn(array $ids): string => implode(',', $ids), $references);
    }
    foreach (array_reverse($page['children'] ?? []) as $child) {
        $addPage($child, $pageId);
    }
    return $pageId;
};
$rootId = $addPage($definition['pages'][0], 0);
$data['sys_template'][$id()] = [
    'pid' => $rootId,
    'title' => $definition['template']['title'],
    'root' => 1,
    // no clear: the site set typo3/fluid-styled-content brings the content rendering
    'clear' => 0,
    'constants' => $definition['template']['constants'],
    'config' => $definition['template']['config'],
];
$handler = $process($data);
$rootUid = (int)$handler->substNEWwithIDs[$rootId];

// Redirects, an editor group with its users (random passwords: nobody logs in as them)
$data = ['sys_redirect' => [], 'be_groups' => [], 'be_users' => []];
foreach ($definition['redirects'] as $redirect) {
    $data['sys_redirect'][$id()] = ['pid' => 0, 'source_host' => '*'] + $redirect;
}
$groups = [];
foreach ($definition['groups'] as $group) {
    $groups[$group['title']] = $id();
    $data['be_groups'][$groups[$group['title']]] = [
        'pid' => 0,
        'title' => $group['title'],
        'description' => $group['description'],
        'db_mountpoints' => $rootUid,
        'tables_select' => 'pages,tt_content,sys_file_reference',
        'tables_modify' => 'pages,tt_content,sys_file_reference',
    ];
}
foreach ($definition['users'] as $user) {
    $data['be_users'][$id()] = [
        'pid' => 0,
        'username' => $user['username'],
        'realName' => $user['realName'],
        'email' => $user['email'],
        // the password policy wants upper case and a special char
        'password' => 'Rc!' . GeneralUtility::makeInstance(Random::class)->generateRandomHexString(32),
        'usergroup' => $groups[$user['group']],
        'options' => 3,
    ];
}
$process($data);

// The site: its own base below the instance, like styleguide's frontend demo
$site = $definition['site'];
GeneralUtility::makeInstance(SiteWriter::class)->write($site['identifier'], [
    'rootPageId' => $rootUid,
    'base' => $site['base'],
    'websiteTitle' => $site['websiteTitle'],
    'dependencies' => ['typo3/fluid-styled-content'],
    'languages' => [[
        'languageId' => 0,
        'title' => 'English',
        'enabled' => true,
        'base' => '/',
        'locale' => 'en_US.UTF-8',
        'navigationTitle' => 'English',
        'flag' => 'en-us-gb',
    ]],
    'errorHandling' => [],
    'routes' => [],
]);
echo $rootUid, "\n";
