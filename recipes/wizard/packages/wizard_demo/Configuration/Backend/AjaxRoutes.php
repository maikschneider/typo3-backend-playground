<?php

use Acme\WizardDemo\Controller\WizardAjaxController;

return [
    'wizard_demo_save' => [
        'path' => '/wizard-demo/save',
        'target' => WizardAjaxController::class . '::saveAction',
    ],
];
