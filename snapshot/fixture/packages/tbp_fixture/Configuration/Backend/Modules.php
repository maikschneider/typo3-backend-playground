<?php

use Tbp\Fixture\Controller\FixtureController;

return [
    'web_tbpfixture' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/tbp-fixture',
        'iconIdentifier' => 'module-tbp-fixture',
        'labels' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_mod.xlf',
        'inheritNavigationComponentFromMainModule' => false,
        'routes' => [
            '_default' => [
                'target' => FixtureController::class . '::indexAction',
            ],
        ],
    ],
];
