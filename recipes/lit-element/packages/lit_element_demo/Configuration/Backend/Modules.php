<?php

use Acme\LitElementDemo\Controller\ChecklistController;

return [
    'web_litelementdemo' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/lit-element-demo',
        'iconIdentifier' => 'module-lit-element-demo',
        'labels' => 'LLL:EXT:lit_element_demo/Resources/Private/Language/locallang_mod.xlf',
        'inheritNavigationComponentFromMainModule' => false,
        'routes' => [
            '_default' => [
                'target' => ChecklistController::class . '::indexAction',
            ],
        ],
    ],
];
