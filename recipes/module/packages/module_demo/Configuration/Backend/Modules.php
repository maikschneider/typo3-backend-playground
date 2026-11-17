<?php

use Acme\ModuleDemo\Controller\ImportController;

return [
    'web_moduledemo' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/module-demo',
        'iconIdentifier' => 'module-module-demo',
        'labels' => 'LLL:EXT:module_demo/Resources/Private/Language/locallang_mod.xlf',
        'inheritNavigationComponentFromMainModule' => false,
        'routes' => [
            '_default' => [
                'target' => ImportController::class . '::indexAction',
            ],
        ],
    ],
];
