<?php

use Acme\WizardDemo\Controller\WizardController;

return [
    'web_wizarddemo' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/wizard-demo',
        'iconIdentifier' => 'module-wizard-demo',
        'labels' => 'LLL:EXT:wizard_demo/Resources/Private/Language/locallang_mod.xlf',
        'inheritNavigationComponentFromMainModule' => false,
        'routes' => [
            '_default' => [
                'target' => WizardController::class . '::indexAction',
            ],
        ],
    ],
];
