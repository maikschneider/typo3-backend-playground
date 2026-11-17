<?php

use Acme\AjaxActionDemo\Controller\CacheWarmupController;

return [
    'web_ajaxactiondemo' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/ajax-action-demo',
        'iconIdentifier' => 'module-ajax-action-demo',
        'labels' => 'LLL:EXT:ajax_action_demo/Resources/Private/Language/locallang_mod.xlf',
        'inheritNavigationComponentFromMainModule' => false,
        'routes' => [
            '_default' => [
                'target' => CacheWarmupController::class . '::indexAction',
            ],
        ],
    ],
];
