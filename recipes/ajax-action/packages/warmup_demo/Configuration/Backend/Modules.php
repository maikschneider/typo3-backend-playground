<?php

use Acme\WarmupDemo\Controller\CacheWarmupController;

return [
    'web_warmupdemo' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/warmup-demo',
        'iconIdentifier' => 'module-warmup-demo',
        'labels' => 'LLL:EXT:warmup_demo/Resources/Private/Language/locallang_mod.xlf',
        'inheritNavigationComponentFromMainModule' => false,
        'routes' => [
            '_default' => [
                'target' => CacheWarmupController::class . '::indexAction',
            ],
        ],
    ],
];
