<?php

use Acme\WizardFormDemo\Controller\EventController;

return [
    'web_wizardformdemo' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/wizard-form-demo',
        'iconIdentifier' => 'module-wizard-form-demo',
        'labels' => 'LLL:EXT:wizard_form_demo/Resources/Private/Language/locallang_mod.xlf',
        'inheritNavigationComponentFromMainModule' => false,
        'routes' => [
            '_default' => [
                'target' => EventController::class . '::indexAction',
            ],
        ],
    ],
];
